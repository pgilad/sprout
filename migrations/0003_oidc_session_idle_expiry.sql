ALTER TABLE oidc_sessions ADD COLUMN idle_expires_at INTEGER NOT NULL DEFAULT 0;

UPDATE oidc_sessions SET idle_expires_at = expires_at;
