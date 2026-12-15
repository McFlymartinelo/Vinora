-- Cache catalogue partagé des fiches vin enrichies + paramètres de cave.
--
-- `wine_catalog` est volontairement global (sans user_id) : la fiche
-- œnologique d'un vin ne dépend pas du propriétaire et peut être réutilisée
-- sans nouvel appel IA. `wines` reste la référence de la bouteille en cave
-- (liée aux achats, positions de stock et dégustations) et pointe vers la
-- fiche catalogue via `catalog_id`.

CREATE TABLE IF NOT EXISTS wine_catalog (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cache_key TEXT NOT NULL UNIQUE CHECK (length(cache_key) BETWEEN 1 AND 500),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 180),
  winery TEXT NOT NULL CHECK (length(trim(winery)) BETWEEN 1 AND 180),
  appellation TEXT NOT NULL CHECK (length(trim(appellation)) BETWEEN 1 AND 180),
  region TEXT NOT NULL CHECK (length(trim(region)) BETWEEN 1 AND 120),
  country TEXT NOT NULL CHECK (length(trim(country)) BETWEEN 1 AND 100),
  color TEXT NOT NULL CHECK (color IN ('RED', 'WHITE', 'ROSE', 'SPARKLING', 'SWEET')),
  vintage INTEGER CHECK (vintage IS NULL OR (typeof(vintage) = 'integer' AND vintage BETWEEN 1800 AND 2200)),
  grapes_json TEXT NOT NULL DEFAULT '[]',
  drink_from_year INTEGER NOT NULL CHECK (typeof(drink_from_year) = 'integer' AND drink_from_year BETWEEN 1800 AND 2200),
  peak_start_year INTEGER NOT NULL CHECK (typeof(peak_start_year) = 'integer' AND peak_start_year BETWEEN 1800 AND 2200),
  peak_end_year INTEGER NOT NULL CHECK (typeof(peak_end_year) = 'integer' AND peak_end_year BETWEEN 1800 AND 2200),
  drink_until_year INTEGER NOT NULL CHECK (typeof(drink_until_year) = 'integer' AND drink_until_year BETWEEN 1800 AND 2200),
  serving_temp_c INTEGER NOT NULL CHECK (typeof(serving_temp_c) = 'integer' AND serving_temp_c BETWEEN 0 AND 30),
  decanting_minutes INTEGER NOT NULL CHECK (typeof(decanting_minutes) = 'integer' AND decanting_minutes BETWEEN 0 AND 240),
  food_pairings_json TEXT NOT NULL DEFAULT '[]',
  sommelier_note TEXT NOT NULL DEFAULT '',
  alcohol_by_volume REAL CHECK (alcohol_by_volume IS NULL OR (alcohol_by_volume >= 0 AND alcohol_by_volume <= 30)),
  wine_type TEXT NOT NULL DEFAULT 'still' CHECK (wine_type IN ('still', 'sparkling', 'champagne', 'fortified', 'sweet', 'other')),
  source TEXT NOT NULL DEFAULT 'ai' CHECK (source IN ('ai', 'manual', 'fallback')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (drink_from_year <= peak_start_year),
  CHECK (peak_start_year <= peak_end_year),
  CHECK (peak_end_year <= drink_until_year)
);

CREATE INDEX IF NOT EXISTS idx_wine_catalog_identity
  ON wine_catalog(winery COLLATE NOCASE, name COLLATE NOCASE, appellation COLLATE NOCASE, vintage, color);

ALTER TABLE wines ADD COLUMN catalog_id INTEGER REFERENCES wine_catalog(id) ON DELETE SET NULL;
ALTER TABLE wines ADD COLUMN peak_start_year INTEGER;
ALTER TABLE wines ADD COLUMN peak_end_year INTEGER;
ALTER TABLE wines ADD COLUMN serving_temp_c INTEGER;
ALTER TABLE wines ADD COLUMN decanting_minutes INTEGER;
ALTER TABLE wines ADD COLUMN food_pairings_json TEXT;
ALTER TABLE wines ADD COLUMN sommelier_note TEXT;
ALTER TABLE wines ADD COLUMN alcohol_by_volume REAL;

CREATE INDEX IF NOT EXISTS idx_wines_catalog
  ON wines(catalog_id);

ALTER TABLE user_settings ADD COLUMN cellar_temp_c INTEGER NOT NULL DEFAULT 12
  CHECK (typeof(cellar_temp_c) = 'integer' AND cellar_temp_c BETWEEN 4 AND 24);
