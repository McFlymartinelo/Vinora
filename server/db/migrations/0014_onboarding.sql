-- Tutoriel « Premiers pas » : ce que l'utilisateur a vu ou masqué.
-- Les étapes elles-mêmes (cave, bouteille, stock) se déduisent des données réelles.
CREATE TABLE IF NOT EXISTS user_onboarding (
  user_id INTEGER PRIMARY KEY REFERENCES aura_users(id) ON DELETE CASCADE,
  welcome_seen_at TEXT,
  guard_seen_at TEXT,
  dismissed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
