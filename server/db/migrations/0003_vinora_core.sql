-- Schéma métier VINORA. Quantités en positions/mouvements, jamais sur wines.

CREATE TABLE IF NOT EXISTS media_assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES aura_users(id) ON DELETE RESTRICT,
  storage_key TEXT NOT NULL CHECK (length(storage_key) BETWEEN 16 AND 180),
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/webp')),
  size_bytes INTEGER NOT NULL CHECK (typeof(size_bytes) = 'integer' AND size_bytes BETWEEN 1 AND 12000000),
  width INTEGER NOT NULL CHECK (typeof(width) = 'integer' AND width BETWEEN 1 AND 12000),
  height INTEGER NOT NULL CHECK (typeof(height) = 'integer' AND height BETWEEN 1 AND 12000),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  created_at TEXT NOT NULL,
  UNIQUE (id, user_id),
  UNIQUE (user_id, storage_key)
);

CREATE TABLE IF NOT EXISTS wines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES aura_users(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 180),
  domaine TEXT CHECK (domaine IS NULL OR length(domaine) <= 180),
  producer TEXT CHECK (producer IS NULL OR length(producer) <= 180),
  appellation TEXT CHECK (appellation IS NULL OR length(appellation) <= 180),
  region TEXT CHECK (region IS NULL OR length(region) <= 120),
  country TEXT CHECK (country IS NULL OR length(country) <= 100),
  color TEXT NOT NULL CHECK (color IN ('red', 'white', 'rose', 'orange', 'other')),
  wine_type TEXT NOT NULL CHECK (wine_type IN ('still', 'sparkling', 'fortified', 'sweet', 'other')),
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

CREATE INDEX IF NOT EXISTS idx_wines_owner_name
  ON wines(user_id, name COLLATE NOCASE, id);
CREATE INDEX IF NOT EXISTS idx_wines_owner_color
  ON wines(user_id, color, archived_at);
CREATE INDEX IF NOT EXISTS idx_wines_owner_drink_window
  ON wines(user_id, drink_from_year, drink_to_year, archived_at);

CREATE TABLE IF NOT EXISTS wine_grapes (
  wine_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  grape_name TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(grape_name)) BETWEEN 1 AND 100),
  PRIMARY KEY (wine_id, grape_name),
  FOREIGN KEY (wine_id, user_id) REFERENCES wines(id, user_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES aura_users(id) ON DELETE RESTRICT,
  parent_id INTEGER,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  kind TEXT NOT NULL CHECK (kind IN ('cellar', 'shelf', 'rack', 'row', 'slot', 'other')),
  sort_order INTEGER NOT NULL DEFAULT 0 CHECK (typeof(sort_order) = 'integer'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  UNIQUE (id, user_id),
  FOREIGN KEY (parent_id, user_id) REFERENCES locations(id, user_id) ON DELETE RESTRICT,
  CHECK (parent_id IS NULL OR parent_id <> id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_locations_active_child_name
  ON locations(user_id, parent_id, name COLLATE NOCASE)
  WHERE parent_id IS NOT NULL AND archived_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_locations_active_root_name
  ON locations(user_id, name COLLATE NOCASE)
  WHERE parent_id IS NULL AND archived_at IS NULL;

CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES aura_users(id) ON DELETE RESTRICT,
  purchased_on TEXT NOT NULL CHECK (length(purchased_on) = 10),
  supplier TEXT CHECK (supplier IS NULL OR length(supplier) <= 180),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  created_at TEXT NOT NULL,
  UNIQUE (id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_purchases_owner_date
  ON purchases(user_id, purchased_on DESC, id DESC);

CREATE TABLE IF NOT EXISTS purchase_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  purchase_id INTEGER NOT NULL,
  wine_id INTEGER NOT NULL,
  quantity_received INTEGER NOT NULL CHECK (typeof(quantity_received) = 'integer' AND quantity_received BETWEEN 1 AND 10000),
  unit_price_cents INTEGER CHECK (unit_price_cents IS NULL OR (typeof(unit_price_cents) = 'integer' AND unit_price_cents >= 0)),
  currency_code TEXT NOT NULL DEFAULT 'EUR' CHECK (currency_code = 'EUR'),
  created_at TEXT NOT NULL,
  UNIQUE (id, user_id),
  UNIQUE (id, user_id, wine_id),
  FOREIGN KEY (purchase_id, user_id) REFERENCES purchases(id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (wine_id, user_id) REFERENCES wines(id, user_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_purchase_lines_wine
  ON purchase_lines(user_id, wine_id, id);

CREATE TABLE IF NOT EXISTS stock_positions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  purchase_line_id INTEGER NOT NULL,
  wine_id INTEGER NOT NULL,
  location_id INTEGER NOT NULL,
  quantity_on_hand INTEGER NOT NULL CHECK (typeof(quantity_on_hand) = 'integer' AND quantity_on_hand >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, user_id),
  UNIQUE (id, user_id, wine_id),
  UNIQUE (purchase_line_id, location_id),
  FOREIGN KEY (purchase_line_id, user_id, wine_id) REFERENCES purchase_lines(id, user_id, wine_id) ON DELETE RESTRICT,
  FOREIGN KEY (location_id, user_id) REFERENCES locations(id, user_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_stock_positions_owner_location
  ON stock_positions(user_id, location_id, quantity_on_hand);
CREATE INDEX IF NOT EXISTS idx_stock_positions_owner_wine
  ON stock_positions(user_id, wine_id, quantity_on_hand);

CREATE TABLE IF NOT EXISTS tastings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  wine_id INTEGER NOT NULL,
  stock_position_id INTEGER NOT NULL,
  quantity_consumed INTEGER NOT NULL DEFAULT 1 CHECK (typeof(quantity_consumed) = 'integer' AND quantity_consumed BETWEEN 1 AND 10000),
  tasted_at TEXT NOT NULL,
  vintage_snapshot INTEGER CHECK (vintage_snapshot IS NULL OR (typeof(vintage_snapshot) = 'integer' AND vintage_snapshot BETWEEN 1800 AND 2200)),
  rating_tenths INTEGER CHECK (rating_tenths IS NULL OR (typeof(rating_tenths) = 'integer' AND rating_tenths BETWEEN 0 AND 100)),
  comment TEXT CHECK (comment IS NULL OR length(comment) <= 4000),
  pairing TEXT CHECK (pairing IS NULL OR length(pairing) <= 500),
  created_at TEXT NOT NULL,
  UNIQUE (id, user_id, wine_id),
  FOREIGN KEY (wine_id, user_id) REFERENCES wines(id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (stock_position_id, user_id, wine_id) REFERENCES stock_positions(id, user_id, wine_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_tastings_owner_date
  ON tastings(user_id, tasted_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_tastings_owner_wine
  ON tastings(user_id, wine_id, tasted_at DESC);

CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  wine_id INTEGER NOT NULL,
  stock_position_id INTEGER NOT NULL,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('receipt', 'consume', 'transfer_in', 'transfer_out', 'adjustment')),
  quantity_delta INTEGER NOT NULL CHECK (typeof(quantity_delta) = 'integer'),
  reason TEXT CHECK (reason IS NULL OR length(reason) <= 500),
  tasting_id INTEGER,
  transfer_id TEXT CHECK (transfer_id IS NULL OR length(transfer_id) BETWEEN 16 AND 100),
  created_at TEXT NOT NULL,
  FOREIGN KEY (stock_position_id, user_id, wine_id) REFERENCES stock_positions(id, user_id, wine_id) ON DELETE RESTRICT,
  FOREIGN KEY (tasting_id, user_id, wine_id) REFERENCES tastings(id, user_id, wine_id) ON DELETE RESTRICT,
  CHECK (
    (movement_type IN ('receipt', 'transfer_in') AND quantity_delta > 0)
    OR (movement_type IN ('consume', 'transfer_out') AND quantity_delta < 0)
    OR (movement_type = 'adjustment' AND quantity_delta <> 0)
  ),
  CHECK ((movement_type = 'consume' AND tasting_id IS NOT NULL) OR (movement_type <> 'consume' AND tasting_id IS NULL)),
  CHECK ((movement_type IN ('transfer_in', 'transfer_out') AND transfer_id IS NOT NULL) OR (movement_type NOT IN ('transfer_in', 'transfer_out') AND transfer_id IS NULL)),
  CHECK (movement_type <> 'adjustment' OR length(trim(COALESCE(reason, ''))) > 0)
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_owner_wine_date
  ON stock_movements(user_id, wine_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_transfer
  ON stock_movements(user_id, transfer_id)
  WHERE transfer_id IS NOT NULL;

CREATE TRIGGER IF NOT EXISTS trg_stock_movements_no_update
BEFORE UPDATE ON stock_movements
BEGIN
  SELECT RAISE(ABORT, 'stock movements are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_stock_movements_no_delete
BEFORE DELETE ON stock_movements
BEGIN
  SELECT RAISE(ABORT, 'stock movements are append-only');
END;

CREATE TABLE IF NOT EXISTS user_settings (
  user_id INTEGER PRIMARY KEY REFERENCES aura_users(id) ON DELETE RESTRICT,
  timezone TEXT NOT NULL DEFAULT 'Europe/Paris' CHECK (length(timezone) BETWEEN 1 AND 80),
  warning_years INTEGER NOT NULL DEFAULT 2 CHECK (typeof(warning_years) = 'integer' AND warning_years BETWEEN 0 AND 10),
  reminders_enabled INTEGER NOT NULL DEFAULT 1 CHECK (reminders_enabled IN (0, 1)),
  weekly_digest_enabled INTEGER NOT NULL DEFAULT 0 CHECK (weekly_digest_enabled IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id INTEGER NOT NULL REFERENCES aura_users(id) ON DELETE RESTRICT,
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 128),
  request_sha256 TEXT NOT NULL CHECK (length(request_sha256) = 64),
  response_json TEXT NOT NULL CHECK (length(response_json) <= 16000),
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_idempotency_created
  ON idempotency_keys(created_at);
