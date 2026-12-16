-- Catalogue visuel de référence partagé, alimenté uniquement par les
-- échantillons de collecte confirmés et anonymisés (aucun user_id, aucune
-- session, aucun media_asset privé). L'index personnel reste prioritaire.

CREATE TABLE IF NOT EXISTS shared_visual_references (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference_key TEXT NOT NULL UNIQUE CHECK (length(reference_key) BETWEEN 1 AND 500),
  winery TEXT NOT NULL DEFAULT '' CHECK (length(winery) <= 180),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 180),
  appellation TEXT NOT NULL DEFAULT '' CHECK (length(appellation) <= 180),
  vintage INTEGER CHECK (vintage IS NULL OR (typeof(vintage) = 'integer' AND vintage BETWEEN 1800 AND 2200)),
  color TEXT CHECK (color IS NULL OR color IN ('RED', 'WHITE', 'ROSE', 'SPARKLING', 'SWEET')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS shared_visual_embeddings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference_id INTEGER NOT NULL REFERENCES shared_visual_references(id) ON DELETE CASCADE,
  embedding BLOB NOT NULL CHECK (length(embedding) BETWEEN 4 AND 16384 AND length(embedding) % 4 = 0),
  dimensions INTEGER NOT NULL CHECK (typeof(dimensions) = 'integer' AND dimensions BETWEEN 1 AND 4096),
  model TEXT NOT NULL CHECK (length(trim(model)) BETWEEN 1 AND 80),
  source_hash TEXT NOT NULL CHECK (length(source_hash) = 64),
  crop_index INTEGER NOT NULL DEFAULT 0 CHECK (typeof(crop_index) = 'integer' AND crop_index BETWEEN 0 AND 15),
  created_at TEXT NOT NULL,
  UNIQUE (model, source_hash, crop_index),
  CHECK (length(embedding) = dimensions * 4)
);

CREATE INDEX IF NOT EXISTS idx_shared_visual_embeddings_model
  ON shared_visual_embeddings(model, dimensions, reference_id);
CREATE INDEX IF NOT EXISTS idx_shared_visual_embeddings_source
  ON shared_visual_embeddings(model, source_hash);
