CREATE TABLE oidc_login_attempts (
    browser_key BLOB PRIMARY KEY NOT NULL,
    state_key BLOB NOT NULL,
    nonce TEXT NOT NULL,
    verifier TEXT NOT NULL,
    return_path TEXT NOT NULL,
    expires_at INTEGER NOT NULL
) STRICT;

CREATE TABLE oidc_sessions (
    session_key BLOB PRIMARY KEY NOT NULL,
    expires_at INTEGER NOT NULL
) STRICT;
