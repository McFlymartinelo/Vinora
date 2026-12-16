-- Notes de dégustation détaillées (nez, bouche, finale) : JSON {"nose":[],"palate":[],"finish":[]}.
ALTER TABLE tastings ADD COLUMN notes_json TEXT
  CHECK (notes_json IS NULL OR (json_valid(notes_json) AND length(notes_json) <= 2000));
