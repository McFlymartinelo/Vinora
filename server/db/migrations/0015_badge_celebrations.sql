-- Badges déjà fêtés : plus haut niveau annoncé par badge, au format JSON
-- ({"region:bordeaux": 2, "collection:explorateur": 1}).
-- Sans ligne, la cave existante sert de point de départ et rien n'est annoncé.
CREATE TABLE IF NOT EXISTS user_badge_celebrations (
  user_id INTEGER PRIMARY KEY REFERENCES aura_users(id) ON DELETE CASCADE,
  seen TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
