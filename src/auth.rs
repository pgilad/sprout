use std::{env, error::Error, io, sync::Arc, time::Duration};

use axum::{
    Form, Json, Router,
    extract::{Query, Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::Next,
    response::{IntoResponse, Redirect, Response},
    routing::{get, post},
};
use axum_extra::extract::cookie::{Cookie, CookieJar, SameSite};
use chrono::Utc;
use openidconnect::{
    AuthorizationCode, ClientId, ClientSecret, CsrfToken, EndpointMaybeSet, EndpointNotSet,
    EndpointSet, IssuerUrl, Nonce, PkceCodeChallenge, PkceCodeVerifier, RedirectUrl, TokenResponse,
    core::{CoreAuthenticationFlow, CoreClient, CoreProviderMetadata},
    reqwest::{self, Url},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{FromRow, SqlitePool};

use crate::ApiError;

const LOGIN_COOKIE: &str = "__Host-sprout_login";
const SESSION_COOKIE: &str = "__Host-sprout_session";
const LOGIN_SECONDS: i64 = 600;
const SESSION_IDLE_SECONDS: i64 = 24 * 60 * 60;
const SESSION_MAX_SECONDS: i64 = 30 * 24 * 60 * 60;
const CALLBACK_PATH: &str = "/api/auth/callback";
const SIGN_IN_FAILED: &str = "/?signin=failed";

type DiscoveredClient = CoreClient<
    EndpointSet,
    EndpointNotSet,
    EndpointNotSet,
    EndpointNotSet,
    EndpointMaybeSet,
    EndpointMaybeSet,
>;

pub struct Oidc {
    db: SqlitePool,
    issuer: IssuerUrl,
    client_id: ClientId,
    secret: ClientSecret,
    redirect_uri: RedirectUrl,
    origin: String,
    http: reqwest::Client,
}

impl Oidc {
    pub fn from_env(db: SqlitePool) -> Result<Option<Self>, Box<dyn Error>> {
        let issuer = setting("SPROUT_OIDC_ISSUER")?;
        let client_id = setting("SPROUT_OIDC_CLIENT_ID")?;
        let secret = setting("SPROUT_OIDC_CLIENT_SECRET")?;
        let secret_file = env::var_os("SPROUT_OIDC_CLIENT_SECRET_FILE");
        let ca_file = env::var_os("SPROUT_OIDC_CA_FILE");
        let public_url = setting("SPROUT_PUBLIC_URL")?;

        if issuer.is_none()
            && client_id.is_none()
            && secret.is_none()
            && secret_file.is_none()
            && ca_file.is_none()
            && public_url.is_none()
        {
            return Ok(None);
        }

        let issuer = IssuerUrl::new(required(issuer, "SPROUT_OIDC_ISSUER")?)?;
        let client_id = ClientId::new(required(client_id, "SPROUT_OIDC_CLIENT_ID")?);
        let secret = match (secret, secret_file) {
            (Some(_), Some(_)) => {
                return Err(config_error("Set only one OIDC client secret source.").into());
            }
            (Some(secret), None) => secret,
            (None, Some(path)) => std::fs::read_to_string(path)
                .map_err(|_| config_error("Could not read SPROUT_OIDC_CLIENT_SECRET_FILE."))?
                .trim_end_matches(['\r', '\n'])
                .to_owned(),
            (None, None) => String::new(),
        };
        let secret = ClientSecret::new(required(Some(secret), "SPROUT_OIDC_CLIENT_SECRET")?);
        let public_url = Url::parse(&required(public_url, "SPROUT_PUBLIC_URL")?)
            .map_err(|_| config_error("SPROUT_PUBLIC_URL must be an absolute URL."))?;

        if !valid_url(issuer.url()) || issuer.url().query().is_some() {
            return Err(config_error("SPROUT_OIDC_ISSUER must be an HTTPS issuer URL.").into());
        }
        if !valid_url(&public_url) || public_url.path() != "/" || public_url.query().is_some() {
            return Err(
                config_error("SPROUT_PUBLIC_URL must be an HTTPS origin without a path.").into(),
            );
        }

        let origin = public_url.origin().ascii_serialization();
        let redirect_uri = RedirectUrl::new(format!("{origin}{CALLBACK_PATH}"))?;
        let mut http = reqwest::Client::builder()
            .https_only(issuer.url().scheme() == "https")
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(10));
        if let Some(path) = ca_file {
            let pem = std::fs::read(path)
                .map_err(|_| config_error("Could not read SPROUT_OIDC_CA_FILE."))?;
            let certificates = reqwest::Certificate::from_pem_bundle(&pem)?;
            if certificates.is_empty() {
                return Err(
                    config_error("SPROUT_OIDC_CA_FILE must contain PEM certificates.").into(),
                );
            }
            for certificate in certificates {
                http = http.add_root_certificate(certificate);
            }
        }
        let http = http.build()?;

        Ok(Some(Self {
            db,
            issuer,
            client_id,
            secret,
            redirect_uri,
            origin,
            http,
        }))
    }

    pub fn routes(self: Arc<Self>) -> Router {
        Router::new()
            .route("/session", get(session))
            .route("/login", post(login))
            .route("/callback", get(callback))
            .route("/logout", post(logout))
            .with_state(self)
    }

    async fn discover(&self) -> Result<DiscoveredClient, ()> {
        let metadata = CoreProviderMetadata::discover_async(self.issuer.clone(), &self.http)
            .await
            .map_err(|_| ())?;
        if !valid_url(metadata.authorization_endpoint().url())
            || !metadata
                .token_endpoint()
                .is_some_and(|endpoint| valid_url(endpoint.url()))
        {
            return Err(());
        }
        Ok(CoreClient::from_provider_metadata(
            metadata,
            self.client_id.clone(),
            Some(self.secret.clone()),
        )
        .set_redirect_uri(self.redirect_uri.clone()))
    }

    fn key(&self, token: &str) -> Vec<u8> {
        let mut digest = Sha256::new();
        digest.update(self.redirect_uri.as_str());
        digest.update([0]);
        digest.update(self.issuer.as_str());
        digest.update([0]);
        digest.update(self.client_id.as_str());
        digest.update([0]);
        digest.update(token);
        digest.finalize().to_vec()
    }

    fn cookie_key(&self, jar: &CookieJar, name: &str) -> Option<Vec<u8>> {
        jar.get(name).map(|cookie| self.key(cookie.value()))
    }

    async fn signed_in(&self, jar: &CookieJar) -> Result<bool, ApiError> {
        let Some(key) = self.cookie_key(jar, SESSION_COOKIE) else {
            return Ok(false);
        };
        Ok(sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM oidc_sessions
                           WHERE session_key = ? AND expires_at > unixepoch()
                             AND idle_expires_at > unixepoch())",
        )
        .bind(key)
        .fetch_one(&self.db)
        .await?)
    }

    async fn renew_session(&self, jar: &CookieJar) -> Result<bool, ApiError> {
        let Some(key) = self.cookie_key(jar, SESSION_COOKIE) else {
            return Ok(false);
        };
        let updated = sqlx::query(
            "UPDATE oidc_sessions
             SET idle_expires_at = min(expires_at, max(idle_expires_at, unixepoch() + ?))
             WHERE session_key = ? AND expires_at > unixepoch() AND idle_expires_at > unixepoch()",
        )
        .bind(SESSION_IDLE_SECONDS)
        .bind(key)
        .execute(&self.db)
        .await?;
        Ok(updated.rows_affected() > 0)
    }

    fn check_origin(&self, headers: &HeaderMap) -> Result<(), ApiError> {
        if headers
            .get(header::ORIGIN)
            .and_then(|value| value.to_str().ok())
            != Some(&self.origin)
        {
            return Err(ApiError(
                StatusCode::FORBIDDEN,
                "Open Sprout at its configured address and try again.",
            ));
        }
        Ok(())
    }
}

fn config_error(message: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message.into())
}

fn setting(name: &str) -> Result<Option<String>, io::Error> {
    env::var_os(name)
        .map(|value| {
            value
                .into_string()
                .map_err(|_| config_error(format!("{name} must be valid UTF-8.")))
        })
        .transpose()
}

fn required(value: Option<String>, name: &str) -> Result<String, io::Error> {
    value
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| config_error(format!("Set {name} to enable OIDC.")))
}

fn valid_url(url: &Url) -> bool {
    url.host().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
        && (url.scheme() == "https"
            || (url.scheme() == "http"
                && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))))
}

fn now() -> i64 {
    Utc::now().timestamp()
}

fn random_token() -> String {
    CsrfToken::new_random_len(32).secret().to_owned()
}

fn cookie(name: &'static str, value: String, lifetime: i64) -> Cookie<'static> {
    Cookie::build((name, value))
        .path("/")
        .secure(true)
        .http_only(true)
        .same_site(SameSite::Lax)
        .max_age(time::Duration::seconds(lifetime))
        .build()
}

pub async fn private_response(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response.headers_mut().insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    response
}

pub async fn guard(
    State(oidc): State<Arc<Oidc>>,
    request: Request,
    next: Next,
) -> Result<Response, ApiError> {
    let origin = match *request.method() {
        Method::GET | Method::HEAD | Method::OPTIONS => Ok(()),
        _ => oidc.check_origin(request.headers()),
    };
    let jar = CookieJar::from_headers(request.headers());
    let authenticated = if origin.is_ok() {
        oidc.renew_session(&jar).await?
    } else {
        oidc.signed_in(&jar).await?
    };
    if !authenticated {
        return Err(ApiError(
            StatusCode::UNAUTHORIZED,
            "Sign in to open the journal.",
        ));
    }
    origin?;
    Ok(next.run(request).await)
}

#[derive(Serialize)]
pub struct Session {
    enabled: bool,
    authenticated: bool,
}

pub async fn disabled() -> Json<Session> {
    Json(Session {
        enabled: false,
        authenticated: false,
    })
}

async fn session(State(oidc): State<Arc<Oidc>>, jar: CookieJar) -> Result<Json<Session>, ApiError> {
    Ok(Json(Session {
        enabled: true,
        authenticated: oidc.signed_in(&jar).await?,
    }))
}

#[derive(Deserialize)]
struct LoginForm {
    next: Option<String>,
}

fn return_path(path: Option<&str>) -> &str {
    path.filter(|path| {
        path.strip_prefix("/children/")
            .is_some_and(|id| !id.is_empty() && id.bytes().all(|byte| byte.is_ascii_digit()))
    })
    .unwrap_or("/")
}

async fn login(
    State(oidc): State<Arc<Oidc>>,
    headers: HeaderMap,
    jar: CookieJar,
    Form(form): Form<LoginForm>,
) -> Result<(CookieJar, Redirect), ApiError> {
    oidc.check_origin(&headers)?;
    let Ok(client) = oidc.discover().await else {
        eprintln!("OIDC provider discovery failed during sign-in.");
        return Ok((jar, Redirect::to("/?signin=unavailable")));
    };

    let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
    let (authorize, state, nonce) = client
        .authorize_url(
            CoreAuthenticationFlow::AuthorizationCode,
            CsrfToken::new_random,
            Nonce::new_random,
        )
        .set_pkce_challenge(challenge)
        .url();
    let browser_token = random_token();
    let mut transaction = oidc.db.begin().await?;
    sqlx::query("DELETE FROM oidc_login_attempts WHERE expires_at <= ? OR browser_key = ?")
        .bind(now())
        .bind(oidc.cookie_key(&jar, LOGIN_COOKIE))
        .execute(&mut *transaction)
        .await?;
    sqlx::query(
        "INSERT INTO oidc_login_attempts (browser_key, state_key, nonce, verifier, return_path, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(oidc.key(&browser_token))
    .bind(oidc.key(state.secret()))
    .bind(nonce.secret())
    .bind(verifier.secret())
    .bind(return_path(form.next.as_deref()))
    .bind(now() + LOGIN_SECONDS)
    .execute(&mut *transaction)
    .await?;
    transaction.commit().await?;
    let jar = jar.add(cookie(LOGIN_COOKIE, browser_token, LOGIN_SECONDS));
    Ok((jar, Redirect::to(authorize.as_str())))
}

#[derive(Deserialize)]
struct Callback {
    state: Option<String>,
    code: Option<String>,
    iss: Option<String>,
    error: Option<String>,
}

#[derive(FromRow)]
struct LoginAttempt {
    nonce: String,
    verifier: String,
    return_path: String,
}

async fn callback(
    State(oidc): State<Arc<Oidc>>,
    jar: CookieJar,
    Query(response): Query<Callback>,
) -> Result<(CookieJar, Redirect), ApiError> {
    let (Some(browser_key), Some(state)) = (oidc.cookie_key(&jar, LOGIN_COOKIE), response.state)
    else {
        return Ok((jar, Redirect::to(SIGN_IN_FAILED)));
    };
    let attempt: Option<LoginAttempt> = sqlx::query_as(
        "DELETE FROM oidc_login_attempts WHERE browser_key = ? AND state_key = ? AND expires_at > ?
         RETURNING nonce, verifier, return_path",
    )
    .bind(browser_key)
    .bind(oidc.key(&state))
    .bind(now())
    .fetch_optional(&oidc.db)
    .await?;
    let Some(attempt) = attempt else {
        return Ok((jar, Redirect::to(SIGN_IN_FAILED)));
    };

    let jar = jar.remove(cookie(LOGIN_COOKIE, String::new(), 0));
    let Some(code) = response.code.filter(|code| !code.is_empty()) else {
        return Ok((jar, Redirect::to(SIGN_IN_FAILED)));
    };
    if response.error.is_some()
        || response
            .iss
            .is_some_and(|issuer| issuer != oidc.issuer.as_str())
    {
        return Ok((jar, Redirect::to(SIGN_IN_FAILED)));
    }

    if exchange(&oidc, code, attempt.nonce, attempt.verifier)
        .await
        .is_err()
    {
        eprintln!("OIDC code exchange or ID token validation failed.");
        return Ok((jar, Redirect::to(SIGN_IN_FAILED)));
    }

    let token = random_token();
    let mut transaction = oidc.db.begin().await?;
    sqlx::query(
        "DELETE FROM oidc_sessions
         WHERE expires_at <= unixepoch() OR idle_expires_at <= unixepoch() OR session_key = ?",
    )
    .bind(oidc.cookie_key(&jar, SESSION_COOKIE))
    .execute(&mut *transaction)
    .await?;
    sqlx::query(
        "INSERT INTO oidc_sessions (session_key, expires_at, idle_expires_at)
         VALUES (?, unixepoch() + ?, unixepoch() + ?)",
    )
    .bind(oidc.key(&token))
    .bind(SESSION_MAX_SECONDS)
    .bind(SESSION_IDLE_SECONDS)
    .execute(&mut *transaction)
    .await?;
    transaction.commit().await?;
    let jar = jar.add(cookie(SESSION_COOKIE, token, SESSION_MAX_SECONDS));
    Ok((jar, Redirect::to(&attempt.return_path)))
}

async fn exchange(oidc: &Oidc, code: String, nonce: String, verifier: String) -> Result<(), ()> {
    let client = oidc.discover().await?;
    let tokens = client
        .exchange_code(AuthorizationCode::new(code))
        .map_err(|_| ())?
        .set_pkce_verifier(PkceCodeVerifier::new(verifier))
        .request_async(&oidc.http)
        .await
        .map_err(|_| ())?;
    let id_token = tokens.id_token().ok_or(())?;
    let verifier = client.id_token_verifier();
    let nonce = Nonce::new(nonce);
    id_token.claims(&verifier, &nonce).map_err(|_| ())?;
    Ok(())
}

async fn logout(
    State(oidc): State<Arc<Oidc>>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<impl IntoResponse, ApiError> {
    oidc.check_origin(&headers)?;
    let mut transaction = oidc.db.begin().await?;
    if let Some(key) = oidc.cookie_key(&jar, SESSION_COOKIE) {
        sqlx::query("DELETE FROM oidc_sessions WHERE session_key = ?")
            .bind(key)
            .execute(&mut *transaction)
            .await?;
    }
    if let Some(key) = oidc.cookie_key(&jar, LOGIN_COOKIE) {
        sqlx::query("DELETE FROM oidc_login_attempts WHERE browser_key = ?")
            .bind(key)
            .execute(&mut *transaction)
            .await?;
    }
    transaction.commit().await?;
    Ok((
        jar.remove(cookie(SESSION_COOKIE, String::new(), 0))
            .remove(cookie(LOGIN_COOKIE, String::new(), 0)),
        StatusCode::NO_CONTENT,
    ))
}
