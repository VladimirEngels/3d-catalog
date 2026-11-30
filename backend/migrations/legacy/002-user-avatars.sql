CREATE TABLE IF NOT EXISTS user_avatars (
  user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  image bytea NOT NULL CHECK (octet_length(image) <= 524288),
  revision varchar(64) NOT NULL CHECK (revision ~ '^[0-9a-f]{64}$')
);
