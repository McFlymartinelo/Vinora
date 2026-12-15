-- Ajout de la catégorie « Champagne » aux types de vin.
--
-- SQLite ne permet pas de modifier une contrainte CHECK existante : la table
-- wines est donc reconstruite en conservant les données, les index et les
-- références des tables enfants. Le runner de migrations désactive les clés
-- étrangères le temps de l'execution (voir server/db/migrations.ts).

CREATE TABLE wines_champagne (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES aura_users(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 180),
  domaine TEXT CHECK (domaine IS NULL OR length(domaine) <= 180),
  producer TEXT CHECK (producer IS NULL OR length(producer) <= 180),
  appellation TEXT CHECK (appellation IS NULL OR length(appellation) <= 180),
  region TEXT CHECK (region IS NULL OR length(region) <= 120),
  country TEXT CHECK (country IS NULL OR length(country) <= 100),
  color TEXT NOT NULL CHECK (color IN ('red', 'white', 'rose', 'orange', 'other')),
  wine_type TEXT NOT NULL CHECK (wine_type IN ('still', 'sparkling', 'champagne', 'fortified', 'sweet', 'other')),
  vintage_year INTEGER CHECK (vintage_year IS NULL OR (typeof(vintage_year) = 'integer' AND vintage_year BETWEEN 1800 AND 2200)),
  barcode_ean TEXT CHECK (barcode_ean IS NULL OR (length(barcode_ean) IN (8, 13, 14) AND barcode_ean NOT GLOB '*[^0-9]*')),
  drink_from_year INTEGER NOT NULL CHECK (typeof(drink_from_year) = 'integer' AND drink_from_year BETWEEN 1800 AND 2200),
  drink_to_year INTEGER NOT NULL CHECK (typeof(drink_to_year) = 'integer' AND drink_to_year BETWEEN 1800 AND 2200 AND drink_to_year >= drink_from_year),
  personal_notes TEXT CHECK (personal_notes IS NULL OR length(personal_notes) <= 4000),
  label_asset_id INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  UNIQUE (id, user_id),
  UNIQUE (user_id, barcode_ean),
  FOREIGN KEY (label_asset_id, user_id) REFERENCES media_assets(id, user_id) ON DELETE RESTRICT
);

INSERT INTO wines_champagne (
  id, user_id, name, domaine, producer, appellation, region, country, color,
  wine_type, vintage_year, barcode_ean, drink_from_year, drink_to_year,
  personal_notes, label_asset_id, created_at, updated_at, archived_at
)
SELECT
  id, user_id, name, domaine, producer, appellation, region, country, color,
  wine_type, vintage_year, barcode_ean, drink_from_year, drink_to_year,
  personal_notes, label_asset_id, created_at, updated_at, archived_at
FROM wines;

DROP TABLE wines;

ALTER TABLE wines_champagne RENAME TO wines;

CREATE INDEX idx_wines_owner_name
  ON wines(user_id, name COLLATE NOCASE, id);
CREATE INDEX idx_wines_owner_color
  ON wines(user_id, color, archived_at);
CREATE INDEX idx_wines_owner_drink_window
  ON wines(user_id, drink_from_year, drink_to_year, archived_at);
