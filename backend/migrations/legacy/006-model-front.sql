ALTER TABLE model_versions ADD COLUMN IF NOT EXISTS front_z smallint NOT NULL DEFAULT 1 CHECK (front_z IN (-1, 1));
