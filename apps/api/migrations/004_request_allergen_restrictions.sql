ALTER TABLE cart_items
  ADD COLUMN IF NOT EXISTS excluded_allergens JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS excluded_allergens JSONB NOT NULL DEFAULT '[]'::jsonb;
