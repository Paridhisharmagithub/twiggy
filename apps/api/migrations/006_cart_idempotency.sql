CREATE TABLE IF NOT EXISTS cart_operations (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  operation_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, operation_id)
);

CREATE INDEX IF NOT EXISTS cart_operations_created_idx ON cart_operations(created_at);
