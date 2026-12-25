-- 002_rider_location.sql
-- Rider hot state in Postgres (no Redis). One row per rider, updated on each ping.
-- UNLOGGED per spec §8: high-frequency single-row upserts, no WAL cost.
CREATE UNLOGGED TABLE IF NOT EXISTS rider_locations (
  rider_id uuid PRIMARY KEY REFERENCES riders(id) ON DELETE CASCADE,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  ts timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rider_locations_ts ON rider_locations(ts);

-- Riders a dispatch has already offered an order to (tried set), so we don't re-offer.
CREATE TABLE IF NOT EXISTS order_tried_riders (
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  rider_id uuid NOT NULL REFERENCES riders(id) ON DELETE CASCADE,
  tried_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, rider_id)
);

CREATE INDEX IF NOT EXISTS idx_order_tried_riders_order ON order_tried_riders(order_id);
