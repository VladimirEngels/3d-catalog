CREATE TABLE IF NOT EXISTS system_audit (
  id serial PRIMARY KEY,
  actor_id integer REFERENCES users(id) ON DELETE SET NULL,
  action varchar(16) NOT NULL CHECK (action IN ('login', 'block', 'unblock')),
  target_kind varchar(10) NOT NULL CHECK (target_kind IN ('user', 'team')),
  target_id integer NOT NULL,
  target_label text NOT NULL,
  reason varchar(500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS system_audit_latest_idx ON system_audit (created_at DESC, id DESC);
