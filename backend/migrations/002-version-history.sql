ALTER TABLE model_versions ADD COLUMN uploaded_by integer REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE model_versions ADD COLUMN is_current boolean NOT NULL DEFAULT false;
ALTER TABLE models ADD COLUMN next_version_number integer NOT NULL DEFAULT 2;

UPDATE model_versions v SET is_current = true
WHERE v.id IN (SELECT DISTINCT ON (model_id) id FROM model_versions ORDER BY model_id, version_number DESC);

UPDATE models m SET next_version_number = v.version_number + 1
FROM model_versions v WHERE v.model_id = m.id AND v.is_current;

CREATE UNIQUE INDEX model_versions_one_current ON model_versions (model_id) WHERE is_current;
