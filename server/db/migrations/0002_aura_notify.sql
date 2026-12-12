-- Copie versionnée du schéma Aura Notify 0.5.0.
-- Ne pas modifier le schéma général Aura ; les évolutions locales sont de
-- nouvelles migrations du projet.

CREATE TABLE IF NOT EXISTS aura_push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL CHECK (user_id > 0),
  endpoint TEXT NOT NULL UNIQUE CHECK (length(endpoint) BETWEEN 8 AND 2048),
  p256dh TEXT NOT NULL CHECK (length(p256dh) BETWEEN 8 AND 512),
  auth TEXT NOT NULL CHECK (length(auth) BETWEEN 8 AND 512),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_aura_push_user
  ON aura_push_subscriptions(user_id);

CREATE TABLE IF NOT EXISTS aura_notification_schedule (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL CHECK (user_id > 0),
  key TEXT NOT NULL CHECK (length(key) BETWEEN 1 AND 120),
  at TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 500),
  url TEXT CHECK (url IS NULL OR length(url) <= 500),
  tag TEXT CHECK (tag IS NULL OR length(tag) <= 120),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  sent_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(user_id, key)
);

CREATE INDEX IF NOT EXISTS idx_aura_schedule_due
  ON aura_notification_schedule(sent_at, at);
CREATE INDEX IF NOT EXISTS idx_aura_schedule_user
  ON aura_notification_schedule(user_id, sent_at);
