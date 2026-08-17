CREATE TABLE IF NOT EXISTS user_settings (
  user_id integer PRIMARY KEY,
  player_config_json jsonb NOT NULL,
  player_config_extras_json jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_settings_user_id ON user_settings(user_id);
