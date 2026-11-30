ALTER TABLE users ADD COLUMN IF NOT EXISTS appearance jsonb CHECK (jsonb_typeof(appearance) = 'object');
