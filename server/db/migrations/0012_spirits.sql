-- Spiritueux : références, stock scellé, bouteilles entamées et dégustations.
-- Un spiritueux ne porte ni millésime ni fenêtre de garde : le stock est suivi
-- par nombre de bouteilles scellées et par niveau des bouteilles entamées.

CREATE TABLE IF NOT EXISTS spirits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES aura_users(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 180),
  category TEXT NOT NULL CHECK (category IN ('whisky', 'rhum', 'cognac', 'gin', 'liqueur', 'other')),
  spirit_type TEXT CHECK (spirit_type IS NULL OR length(spirit_type) <= 120),
  producer TEXT CHECK (producer IS NULL OR length(producer) <= 180),
  region TEXT CHECK (region IS NULL OR length(region) <= 160),
  age_label TEXT CHECK (age_label IS NULL OR length(age_label) <= 60),
  abv_tenths INTEGER CHECK (abv_tenths IS NULL OR (typeof(abv_tenths) = 'integer' AND abv_tenths BETWEEN 10 AND 1000)),
  volume_cl INTEGER NOT NULL DEFAULT 70 CHECK (typeof(volume_cl) = 'integer' AND volume_cl BETWEEN 1 AND 1000),
  cask TEXT CHECK (cask IS NULL OR length(cask) <= 160),
  bottled_year INTEGER CHECK (bottled_year IS NULL OR (typeof(bottled_year) = 'integer' AND bottled_year BETWEEN 1800 AND 2200)),
  location_label TEXT CHECK (location_label IS NULL OR length(location_label) <= 160),
  price_cents INTEGER CHECK (price_cents IS NULL OR (typeof(price_cents) = 'integer' AND price_cents >= 0)),
  aromas_json TEXT CHECK (aromas_json IS NULL OR (json_valid(aromas_json) AND length(aromas_json) <= 2000)),
  personal_notes TEXT CHECK (personal_notes IS NULL OR length(personal_notes) <= 4000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  UNIQUE (id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_spirits_owner_name
  ON spirits(user_id, name COLLATE NOCASE, id);
CREATE INDEX IF NOT EXISTS idx_spirits_owner_category
  ON spirits(user_id, category, archived_at);

CREATE TABLE IF NOT EXISTS spirit_stock (
  spirit_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  sealed_quantity INTEGER NOT NULL DEFAULT 0 CHECK (typeof(sealed_quantity) = 'integer' AND sealed_quantity >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (spirit_id, user_id),
  FOREIGN KEY (spirit_id, user_id) REFERENCES spirits(id, user_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS spirit_open_bottles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  spirit_id INTEGER NOT NULL,
  fill_percent INTEGER NOT NULL CHECK (typeof(fill_percent) = 'integer' AND fill_percent BETWEEN 0 AND 100),
  opened_at TEXT NOT NULL,
  finished_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, user_id),
  UNIQUE (id, user_id, spirit_id),
  FOREIGN KEY (spirit_id, user_id) REFERENCES spirits(id, user_id) ON DELETE RESTRICT,
  CHECK ((finished_at IS NULL AND fill_percent BETWEEN 1 AND 100) OR (finished_at IS NOT NULL AND fill_percent = 0))
);

CREATE INDEX IF NOT EXISTS idx_spirit_open_bottles_owner_spirit
  ON spirit_open_bottles(user_id, spirit_id, finished_at, id);

CREATE TABLE IF NOT EXISTS spirit_tastings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  spirit_id INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('open', 'sealed')),
  open_bottle_id INTEGER,
  tasted_at TEXT NOT NULL,
  rating_tenths INTEGER CHECK (rating_tenths IS NULL OR (typeof(rating_tenths) = 'integer' AND rating_tenths BETWEEN 0 AND 100)),
  moment TEXT CHECK (moment IS NULL OR length(moment) <= 60),
  comment TEXT CHECK (comment IS NULL OR length(comment) <= 4000),
  created_at TEXT NOT NULL,
  UNIQUE (id, user_id),
  FOREIGN KEY (spirit_id, user_id) REFERENCES spirits(id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (open_bottle_id, user_id, spirit_id) REFERENCES spirit_open_bottles(id, user_id, spirit_id) ON DELETE RESTRICT,
  CHECK (source = 'sealed' OR open_bottle_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_spirit_tastings_owner_date
  ON spirit_tastings(user_id, tasted_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_spirit_tastings_owner_spirit
  ON spirit_tastings(user_id, spirit_id, tasted_at DESC, id DESC);
