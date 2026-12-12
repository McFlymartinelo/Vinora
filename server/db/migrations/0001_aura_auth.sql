-- Copie versionnée du schéma Aura Auth 0.5.0.
-- Les mises à jour d'Aura ne modifient jamais rétroactivement cette migration.
-- Schéma Aura Auth (SQLite / libSQL).
-- Préfixe `aura_` pour cohabiter avec les tables de l'application.
-- Les emails et pseudos sont stockés en minuscules ; les requêtes ajoutent
-- COLLATE NOCASE en ceinture et bretelles.

CREATE TABLE IF NOT EXISTS aura_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE CHECK (length(email) BETWEEN 3 AND 254),
  password_hash TEXT NOT NULL CHECK (length(password_hash) BETWEEN 20 AND 512),
  display_name TEXT CHECK (display_name IS NULL OR length(display_name) <= 60),
  username TEXT UNIQUE CHECK (
    username IS NULL OR (
      length(username) BETWEEN 2 AND 32
      AND username NOT GLOB '*[^a-z0-9._-]*'
    )
  ),
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
  is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
  token_version INTEGER NOT NULL DEFAULT 0 CHECK (token_version >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS aura_email_otps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES aura_users(id) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  purpose TEXT NOT NULL CHECK (purpose IN ('register', 'login', 'reset')),
  code_hash TEXT NOT NULL CHECK (length(code_hash) = 64),
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_aura_otps_user
  ON aura_email_otps(user_id, purpose);
CREATE INDEX IF NOT EXISTS idx_aura_otps_email
  ON aura_email_otps(email, purpose);
CREATE INDEX IF NOT EXISTS idx_aura_otps_expiry
  ON aura_email_otps(expires_at);
