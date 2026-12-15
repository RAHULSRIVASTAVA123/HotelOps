CREATE TABLE login_attempts (
  key_hash          text PRIMARY KEY,
  failure_count     integer NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
  window_started_at timestamptz NOT NULL,
  locked_until      timestamptz,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX login_attempts_updated_idx ON login_attempts (updated_at);
