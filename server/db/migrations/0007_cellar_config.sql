-- Configuration de la cave : type, capacité, étagères et affectation des niveaux.
ALTER TABLE user_settings ADD COLUMN cellar_type TEXT NOT NULL DEFAULT 'classique'
  CHECK (cellar_type IN ('service', 'vieillissement', 'classique'));

ALTER TABLE user_settings ADD COLUMN cellar_capacity INTEGER NOT NULL DEFAULT 50
  CHECK (typeof(cellar_capacity) = 'integer' AND cellar_capacity BETWEEN 6 AND 480);

ALTER TABLE user_settings ADD COLUMN cellar_shelves INTEGER NOT NULL DEFAULT 5
  CHECK (typeof(cellar_shelves) = 'integer' AND cellar_shelves BETWEEN 2 AND 8);

CREATE TABLE IF NOT EXISTS cellar_shelf_assignments (
  user_id INTEGER NOT NULL REFERENCES user_settings(user_id) ON DELETE CASCADE,
  shelf_no INTEGER NOT NULL CHECK (typeof(shelf_no) = 'integer' AND shelf_no BETWEEN 1 AND 8),
  assignment TEXT NOT NULL CHECK (assignment IN ('Rouge', 'Blanc', 'Rosé', 'Bulles', 'Service', 'Vieillissement', 'À boire', 'Mixte')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, shelf_no)
);

CREATE INDEX IF NOT EXISTS idx_cellar_shelf_assignments_user
  ON cellar_shelf_assignments(user_id, shelf_no);
