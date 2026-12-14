-- Index visuel : empreintes des photos d'étiquettes pour reconnaître une
-- bouteille déjà présente dans la cave sans repasser par l'OCR.
--
-- Une empreinte est rattachée soit à une photo privée (media_asset_id), soit
-- directement à une référence (wine_id) lorsqu'une photo supplémentaire a été
-- confirmée lors d'un scan. Les vecteurs sont stockés en Float32 little-endian.

CREATE TABLE IF NOT EXISTS visual_embeddings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES aura_users(id) ON DELETE RESTRICT,
  media_asset_id INTEGER,
  wine_id INTEGER,
  embedding BLOB NOT NULL CHECK (length(embedding) BETWEEN 4 AND 16384 AND length(embedding) % 4 = 0),
  dimensions INTEGER NOT NULL CHECK (typeof(dimensions) = 'integer' AND dimensions BETWEEN 1 AND 4096),
  model TEXT NOT NULL CHECK (length(trim(model)) BETWEEN 1 AND 80),
  created_at TEXT NOT NULL,
  UNIQUE (id, user_id),
  FOREIGN KEY (media_asset_id, user_id) REFERENCES media_assets(id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (wine_id, user_id) REFERENCES wines(id, user_id) ON DELETE RESTRICT,
  CHECK (media_asset_id IS NOT NULL OR wine_id IS NOT NULL),
  CHECK (length(embedding) = dimensions * 4)
);

CREATE INDEX IF NOT EXISTS idx_visual_embeddings_owner_model
  ON visual_embeddings(user_id, model, id);
CREATE INDEX IF NOT EXISTS idx_visual_embeddings_owner_media
  ON visual_embeddings(user_id, media_asset_id);
CREATE INDEX IF NOT EXISTS idx_visual_embeddings_owner_wine
  ON visual_embeddings(user_id, wine_id);
