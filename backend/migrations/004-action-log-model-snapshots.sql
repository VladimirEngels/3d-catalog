ALTER TABLE action_log DROP CONSTRAINT IF EXISTS action_log_model_id_fkey;
ALTER TABLE action_log ADD COLUMN model_name varchar(200);
ALTER TABLE action_log ADD COLUMN version_number integer;
ALTER TABLE action_log ADD COLUMN private_model_owner_id integer;

UPDATE action_log l SET private_model_owner_id = m.author_id
FROM models m WHERE m.id = l.model_id AND m.team_id = l.team_id AND m.visibility = 'private';
