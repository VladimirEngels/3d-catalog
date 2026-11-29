BEGIN;

ALTER TABLE collections
  ADD COLUMN IF NOT EXISTS creator_id integer REFERENCES users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS visibility varchar(7) NOT NULL DEFAULT 'shared'
    CHECK (visibility IN ('shared', 'private'))
    CHECK (visibility = 'shared' OR creator_id IS NOT NULL);

CREATE INDEX IF NOT EXISTS collections_private_creator_idx
  ON collections (team_id, creator_id) WHERE visibility = 'private';

COMMIT;
