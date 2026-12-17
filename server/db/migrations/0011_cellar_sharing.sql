-- Partage de cave en lecture seule entre comptes.
-- Un propriétaire crée un code ; un autre compte le saisit pour obtenir une
-- autorisation de lecture. Aucune écriture dans la cave d'autrui n'est possible.

CREATE TABLE IF NOT EXISTS cellar_shares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES aura_users(id) ON DELETE CASCADE,
  guest_id INTEGER NOT NULL REFERENCES aura_users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  UNIQUE (owner_id, guest_id),
  CHECK (owner_id <> guest_id)
);

CREATE INDEX IF NOT EXISTS idx_cellar_shares_guest ON cellar_shares(guest_id, owner_id);

CREATE TABLE IF NOT EXISTS cellar_share_invites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES aura_users(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE CHECK (length(code) BETWEEN 12 AND 32),
  label TEXT CHECK (label IS NULL OR length(label) <= 80),
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_cellar_share_invites_owner ON cellar_share_invites(owner_id, created_at);
