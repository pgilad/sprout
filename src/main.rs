use std::{
    env, io,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    path::PathBuf,
    sync::Arc,
    time::Duration,
};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, State},
    http::{StatusCode, header},
    middleware,
    response::{IntoResponse, Response},
    routing::get,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use chrono::{Datelike, NaiveDate, Utc};
use image::codecs::webp::WebPDecoder;
use openidconnect::reqwest;
use serde::{Deserialize, Serialize};
use sqlx::{
    FromRow, SqlitePool,
    sqlite::{SqliteConnectOptions, SqliteJournalMode},
};
use tower_http::services::{ServeDir, ServeFile};

mod auth;

const HEALTH_PATH: &str = "/healthz";

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let address = env::var("SPROUT_ADDR").unwrap_or_else(|_| "127.0.0.1:3000".to_owned());
    if env::args_os()
        .nth(1)
        .is_some_and(|arg| arg == "--healthcheck")
    {
        return healthcheck(&address).await;
    }

    let db_path = database_path()?;
    if let Some(parent) = db_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let pool = SqlitePool::connect_with(
        SqliteConnectOptions::new()
            .filename(db_path)
            .create_if_missing(true)
            .foreign_keys(true)
            .journal_mode(SqliteJournalMode::Wal)
            .busy_timeout(Duration::from_secs(5)),
    )
    .await?;
    sqlx::migrate!().run(&pool).await?;

    let oidc = auth::Oidc::from_env(pool.clone())?;
    let health = get(health).with_state(pool.clone());
    let journal = Router::new()
        .route("/journal", get(journal))
        .route("/children", axum::routing::post(create_child))
        .route(
            "/children/{id}",
            axum::routing::put(update_child).delete(delete_child),
        )
        .route("/children/{id}/photo", get(child_photo))
        .route(
            "/children/{id}/measurements",
            axum::routing::post(create_measurement),
        )
        .route(
            "/measurements/{id}",
            axum::routing::put(update_measurement).delete(delete_measurement),
        )
        .fallback(|| async { ApiError::not_found("API route not found.") })
        .layer(DefaultBodyLimit::max(1024 * 1024))
        .with_state(pool);
    let api = match oidc {
        Some(oidc) => {
            let oidc = Arc::new(oidc);
            journal
                .layer(middleware::from_fn_with_state(oidc.clone(), auth::guard))
                .nest("/auth", oidc.routes())
        }
        None => journal.route("/auth/session", get(auth::disabled)),
    }
    .layer(middleware::from_fn(auth::private_response));

    let web = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("web/build");
    let index = ServeFile::new(web.join("index.html"));
    let app = Router::new()
        .route(HEALTH_PATH, health)
        .nest("/api", api)
        .route_service("/", index.clone())
        .route_service("/children/{id}", index)
        .fallback_service(ServeDir::new(web));

    let listener = tokio::net::TcpListener::bind(&address).await?;
    println!("Sprout is listening at http://{}", listener.local_addr()?);
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}

async fn health(State(db): State<SqlitePool>) -> StatusCode {
    match sqlx::query("SELECT 1 FROM sqlite_schema LIMIT 1")
        .fetch_optional(&db)
        .await
    {
        Ok(_) => StatusCode::NO_CONTENT,
        Err(_) => StatusCode::SERVICE_UNAVAILABLE,
    }
}

async fn healthcheck(address: &str) -> Result<(), Box<dyn std::error::Error>> {
    let address = match address.parse::<SocketAddr>() {
        Ok(mut socket) => {
            match socket.ip() {
                IpAddr::V4(ip) if ip.is_unspecified() => socket.set_ip(Ipv4Addr::LOCALHOST.into()),
                IpAddr::V6(ip) if ip.is_unspecified() => socket.set_ip(Ipv6Addr::LOCALHOST.into()),
                _ => {}
            }
            socket.to_string()
        }
        Err(_) => address.to_owned(),
    };
    let response = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(2))
        .build()?
        .get(format!("http://{address}{HEALTH_PATH}"))
        .send()
        .await?;
    if response.status() != StatusCode::NO_CONTENT {
        return Err(
            io::Error::other(format!("Health check returned {}.", response.status())).into(),
        );
    }
    Ok(())
}

fn database_path() -> Result<PathBuf, std::io::Error> {
    if let Some(path) = env::var_os("SPROUT_DB") {
        return Ok(path.into());
    }
    let data_home = env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .or_else(|| env::home_dir().map(|path| path.join(".local/share")))
        .ok_or_else(|| std::io::Error::other("Set SPROUT_DB or XDG_DATA_HOME."))?;
    Ok(data_home.join("sprout-journal/journal.sqlite3"))
}

#[derive(FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
struct Child {
    id: i64,
    name: String,
    gender: String,
    birth_date: NaiveDate,
    has_photo: bool,
    photo_version: i64,
}

#[derive(FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
struct Measurement {
    id: i64,
    child_id: i64,
    measured_on: NaiveDate,
    height_cm: Option<f64>,
    weight_kg: Option<f64>,
}

#[derive(Serialize)]
struct Journal {
    children: Vec<Child>,
    measurements: Vec<Measurement>,
}

async fn journal(State(db): State<SqlitePool>) -> Result<Json<Journal>, ApiError> {
    let mut read = db.begin().await?;
    let children = sqlx::query_as(
        "SELECT id, name, gender, birth_date, photo IS NOT NULL AS has_photo, photo_version
         FROM children ORDER BY id",
    )
    .fetch_all(&mut *read)
    .await?;
    let measurements = sqlx::query_as(
        "SELECT id, child_id, measured_on, height_cm, weight_kg
         FROM measurements ORDER BY measured_on DESC, id DESC",
    )
    .fetch_all(&mut *read)
    .await?;
    read.commit().await?;
    Ok(Json(Journal {
        children,
        measurements,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChildInput {
    name: String,
    gender: String,
    birth_date: NaiveDate,
    photo: Option<String>,
    #[serde(default)]
    remove_photo: bool,
}

impl ChildInput {
    fn validate(&self) -> Result<(), ApiError> {
        if !(1..=80).contains(&self.name.trim().chars().count()) {
            return Err(ApiError::bad_request(
                "Enter a name with 1 to 80 characters.",
            ));
        }
        if !matches!(
            self.gender.as_str(),
            "girl" | "boy" | "nonbinary" | "another" | "unspecified"
        ) {
            return Err(ApiError::bad_request("Select a gender option."));
        }
        validate_date(self.birth_date)?;
        Ok(())
    }

    fn photo_bytes(&self) -> Result<Option<Vec<u8>>, ApiError> {
        let Some(photo) = &self.photo else {
            return Ok(None);
        };
        if self.remove_photo {
            return Err(ApiError::bad_request(
                "Choose to replace or remove the photo.",
            ));
        }
        let invalid = || ApiError::bad_request("Choose a valid profile image.");
        let content = photo
            .strip_prefix("data:image/webp;base64,")
            .ok_or_else(invalid)?;
        let bytes = STANDARD.decode(content).map_err(|_| invalid())?;
        if bytes.len() > 512 * 1024 {
            return Err(ApiError::bad_request("Choose a smaller photo."));
        }
        let decoder = WebPDecoder::new(std::io::Cursor::new(&bytes)).map_err(|_| invalid())?;
        let (width, height) = image::ImageDecoder::dimensions(&decoder);
        if width == 0 || height == 0 || width > 512 || height > 512 || decoder.has_animation() {
            return Err(invalid());
        }
        image::DynamicImage::from_decoder(decoder).map_err(|_| invalid())?;
        Ok(Some(bytes))
    }
}

async fn create_child(
    State(db): State<SqlitePool>,
    Json(input): Json<ChildInput>,
) -> Result<(StatusCode, Json<Child>), ApiError> {
    input.validate()?;
    let photo = input.photo_bytes()?;
    let child = sqlx::query_as(
        "INSERT INTO children (name, gender, birth_date, photo) VALUES (?, ?, ?, ?)
         RETURNING id, name, gender, birth_date, photo IS NOT NULL AS has_photo, photo_version",
    )
    .bind(input.name.trim())
    .bind(&input.gender)
    .bind(input.birth_date)
    .bind(photo)
    .fetch_one(&db)
    .await?;
    Ok((StatusCode::CREATED, Json(child)))
}

async fn update_child(
    State(db): State<SqlitePool>,
    Path(id): Path<i64>,
    Json(input): Json<ChildInput>,
) -> Result<Json<Child>, ApiError> {
    input.validate()?;
    let photo = input.photo_bytes()?;
    let change_photo = photo.is_some() || input.remove_photo;
    let child = sqlx::query_as(
        "UPDATE children SET name = ?, gender = ?, birth_date = ?,
         photo = CASE WHEN ? THEN ? ELSE photo END, photo_version = photo_version + ?
         WHERE id = ?
         RETURNING id, name, gender, birth_date, photo IS NOT NULL AS has_photo, photo_version",
    )
    .bind(input.name.trim())
    .bind(&input.gender)
    .bind(input.birth_date)
    .bind(change_photo)
    .bind(photo)
    .bind(change_photo)
    .bind(id)
    .fetch_optional(&db)
    .await?
    .ok_or_else(|| ApiError::not_found("Child not found."))?;
    Ok(Json(child))
}

async fn child_photo(
    State(db): State<SqlitePool>,
    Path(id): Path<i64>,
) -> Result<Response, ApiError> {
    let bytes: Option<Vec<u8>> =
        sqlx::query_scalar("SELECT photo FROM children WHERE id = ? AND photo IS NOT NULL")
            .bind(id)
            .fetch_optional(&db)
            .await?;
    let bytes = bytes.ok_or_else(|| ApiError::not_found("Photo not found."))?;
    Ok((
        [
            (header::CONTENT_TYPE, "image/webp"),
            (header::CACHE_CONTROL, "no-cache"),
        ],
        bytes,
    )
        .into_response())
}

async fn delete_child(
    State(db): State<SqlitePool>,
    Path(id): Path<i64>,
) -> Result<StatusCode, ApiError> {
    let result = sqlx::query("DELETE FROM children WHERE id = ?")
        .bind(id)
        .execute(&db)
        .await?;
    if result.rows_affected() == 0 {
        return Err(ApiError::not_found("Child not found."));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MeasurementInput {
    measured_on: NaiveDate,
    height_cm: Option<f64>,
    weight_kg: Option<f64>,
}

impl MeasurementInput {
    fn validate(&self) -> Result<(), ApiError> {
        validate_date(self.measured_on)?;
        let readings = [self.height_cm, self.weight_kg];
        if readings.iter().all(Option::is_none) {
            return Err(ApiError::bad_request("Enter a height, a weight, or both."));
        }
        if readings
            .into_iter()
            .flatten()
            .any(|value| !value.is_finite() || value <= 0.0)
        {
            return Err(ApiError::bad_request(
                "Each measurement must be greater than zero.",
            ));
        }
        Ok(())
    }
}

fn validate_date(date: NaiveDate) -> Result<(), ApiError> {
    let today = Utc::now()
        .with_timezone(&chrono_tz::Asia::Jerusalem)
        .date_naive();
    if date.year() < 1 || date > today {
        return Err(ApiError::bad_request(
            "Enter a valid date on or before today.",
        ));
    }
    Ok(())
}

async fn create_measurement(
    State(db): State<SqlitePool>,
    Path(child_id): Path<i64>,
    Json(input): Json<MeasurementInput>,
) -> Result<(StatusCode, Json<Measurement>), ApiError> {
    input.validate()?;
    let measurement = sqlx::query_as(
        "INSERT INTO measurements (child_id, measured_on, height_cm, weight_kg)
         VALUES (?, ?, ?, ?) RETURNING id, child_id, measured_on, height_cm, weight_kg",
    )
    .bind(child_id)
    .bind(input.measured_on)
    .bind(input.height_cm)
    .bind(input.weight_kg)
    .fetch_one(&db)
    .await?;
    Ok((StatusCode::CREATED, Json(measurement)))
}

async fn update_measurement(
    State(db): State<SqlitePool>,
    Path(id): Path<i64>,
    Json(input): Json<MeasurementInput>,
) -> Result<Json<Measurement>, ApiError> {
    input.validate()?;
    let measurement = sqlx::query_as(
        "UPDATE measurements SET measured_on = ?, height_cm = ?, weight_kg = ? WHERE id = ?
         RETURNING id, child_id, measured_on, height_cm, weight_kg",
    )
    .bind(input.measured_on)
    .bind(input.height_cm)
    .bind(input.weight_kg)
    .bind(id)
    .fetch_optional(&db)
    .await?
    .ok_or_else(|| ApiError::not_found("Measurement not found."))?;
    Ok(Json(measurement))
}

async fn delete_measurement(
    State(db): State<SqlitePool>,
    Path(id): Path<i64>,
) -> Result<StatusCode, ApiError> {
    let result = sqlx::query("DELETE FROM measurements WHERE id = ?")
        .bind(id)
        .execute(&db)
        .await?;
    if result.rows_affected() == 0 {
        return Err(ApiError::not_found("Measurement not found."));
    }
    Ok(StatusCode::NO_CONTENT)
}

struct ApiError(StatusCode, &'static str);

impl ApiError {
    fn bad_request(message: &'static str) -> Self {
        Self(StatusCode::BAD_REQUEST, message)
    }

    fn not_found(message: &'static str) -> Self {
        Self(StatusCode::NOT_FOUND, message)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        #[derive(Serialize)]
        struct ErrorBody {
            error: &'static str,
        }
        (self.0, Json(ErrorBody { error: self.1 })).into_response()
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(error: sqlx::Error) -> Self {
        if let sqlx::Error::Database(database) = &error {
            if database.is_unique_violation() {
                return Self(
                    StatusCode::CONFLICT,
                    "There is already a measurement for this child on that date. Edit the existing entry.",
                );
            }
            if database.is_foreign_key_violation() {
                return Self::not_found("Child not found.");
            }
            match database.message() {
                "measurement_before_birth" => {
                    return Self::bad_request(
                        "The measurement date must be on or after the date of birth.",
                    );
                }
                "birth_after_measurement" => {
                    return Self::bad_request(
                        "The date of birth must be on or before the earliest measurement.",
                    );
                }
                _ => {}
            }
        }
        eprintln!("{error}");
        Self(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Could not access the journal. Try again.",
        )
    }
}
