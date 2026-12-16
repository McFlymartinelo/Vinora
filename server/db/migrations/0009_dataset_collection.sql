-- Mode « collecte dataset » : sessions de capture en magasin et échantillons
-- annotés pour l'entraînement futur du détecteur / de l'identification.
--
-- Rien ici n'écrit dans `wines` ni dans la cave de l'utilisateur : les photos
-- vivent dans `media_assets` et chaque échantillon reste privé à son
-- propriétaire (clés étrangères composées id + user_id).

CREATE TABLE IF NOT EXISTS dataset_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES aura_users(id) ON DELETE RESTRICT,
  store_label TEXT CHECK (store_label IS NULL OR length(store_label) <= 180),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  UNIQUE (id, user_id),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE INDEX IF NOT EXISTS idx_dataset_sessions_owner_started
  ON dataset_sessions(user_id, started_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS dataset_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  media_asset_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('shelf', 'label', 'back_label', 'neck', 'full_bottle')),
  ean TEXT CHECK (ean IS NULL OR (length(ean) IN (8, 13, 14) AND ean NOT GLOB '*[^0-9]*')),
  winery TEXT CHECK (winery IS NULL OR length(winery) <= 180),
  name TEXT CHECK (name IS NULL OR length(name) <= 180),
  appellation TEXT CHECK (appellation IS NULL OR length(appellation) <= 180),
  vintage INTEGER CHECK (vintage IS NULL OR (typeof(vintage) = 'integer' AND vintage BETWEEN 1800 AND 2200)),
  color TEXT CHECK (color IS NULL OR color IN ('RED', 'WHITE', 'ROSE', 'SPARKLING', 'SWEET')),
  boxes_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(boxes_json) AND length(boxes_json) <= 20000),
  label_status TEXT NOT NULL DEFAULT 'unlabeled' CHECK (label_status IN ('unlabeled', 'auto', 'confirmed')),
  quality_json TEXT CHECK (quality_json IS NULL OR (json_valid(quality_json) AND length(quality_json) <= 4000)),
  created_at TEXT NOT NULL,
  UNIQUE (id, user_id),
  FOREIGN KEY (session_id, user_id) REFERENCES dataset_sessions(id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (media_asset_id, user_id) REFERENCES media_assets(id, user_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_dataset_samples_owner_session
  ON dataset_samples(user_id, session_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_dataset_samples_owner_status
  ON dataset_samples(user_id, label_status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_dataset_samples_media
  ON dataset_samples(user_id, media_asset_id);
