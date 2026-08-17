ALTER TABLE plays ADD COLUMN IF NOT EXISTS stable_id text;
ALTER TABLE playbooks ADD COLUMN IF NOT EXISTS stable_id text;

UPDATE plays
SET stable_id = md5(random()::text || clock_timestamp()::text || id::text)
WHERE stable_id IS NULL;

UPDATE playbooks
SET stable_id = md5(random()::text || clock_timestamp()::text || id::text)
WHERE stable_id IS NULL;

ALTER TABLE plays ALTER COLUMN stable_id SET NOT NULL;
ALTER TABLE playbooks ALTER COLUMN stable_id SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_plays_owner_stable_id ON plays(owner_user_id, stable_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_playbooks_owner_stable_id ON playbooks(owner_user_id, stable_id);
