ALTER TABLE models ADD COLUMN IF NOT EXISTS visibility varchar(7) NOT NULL DEFAULT 'shared'
  CHECK (visibility IN ('shared', 'private'));
ALTER TABLE action_log ADD COLUMN IF NOT EXISTS model_id integer REFERENCES models(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS action_log_model_id_idx ON action_log (model_id);
