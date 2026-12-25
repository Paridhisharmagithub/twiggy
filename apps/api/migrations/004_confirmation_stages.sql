ALTER TABLE order_confirmations
  ADD COLUMN IF NOT EXISTS budget_override_prompted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS high_value_prompted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS order_confirmations_expiry_idx
  ON order_confirmations(expires_at)
  WHERE used_at IS NULL;
