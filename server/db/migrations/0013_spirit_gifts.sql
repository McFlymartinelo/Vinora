-- Repère cadeau sur les références spiritueuses.
-- Le cadeau est un attribut de la référence : il compte dans le résumé du bar
-- et peut être filtré, même lorsque le stock est épuisé.

ALTER TABLE spirits ADD COLUMN is_gift INTEGER NOT NULL DEFAULT 0
  CHECK (is_gift IN (0, 1));
ALTER TABLE spirits ADD COLUMN gift_from TEXT
  CHECK (gift_from IS NULL OR length(gift_from) <= 120);
ALTER TABLE spirits ADD COLUMN gift_occasion TEXT
  CHECK (gift_occasion IS NULL OR length(gift_occasion) <= 120);

CREATE INDEX IF NOT EXISTS idx_spirits_owner_gift
  ON spirits(user_id, is_gift, archived_at);
