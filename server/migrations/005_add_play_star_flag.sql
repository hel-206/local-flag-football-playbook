ALTER TABLE plays
  ADD COLUMN IF NOT EXISTS is_starred integer NOT NULL DEFAULT 0 CHECK (is_starred IN (0, 1));

CREATE INDEX IF NOT EXISTS idx_plays_owner_user_id_is_starred_updated_at
  ON plays(owner_user_id, is_starred, updated_at DESC);
