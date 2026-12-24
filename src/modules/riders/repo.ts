import { query } from "../../db";

export async function getRider(id: string) {
  const res = await query(
    `SELECT id, user_id, name, capacity, active_load, status, last_seen_at FROM riders WHERE id = $1`,
    [id],
  );
  return res.rows[0] ?? null;
}

export async function setRiderOnline(id: string) {
  const res = await query(
    `UPDATE riders SET status = 'ONLINE', last_seen_at = now()
     WHERE id = $1 AND status = 'OFFLINE'
     RETURNING id`,
    [id],
  );
  return res.rows[0] ?? null;
}

export async function setRiderOffline(id: string) {
  const res = await query(
    `UPDATE riders SET status = 'OFFLINE' WHERE id = $1 AND status = 'ONLINE'
     RETURNING id`,
    [id],
  );
  return res.rows[0] ?? null;
}

export async function setRiderLastSeen(id: string) {
  await query(
    `UPDATE riders SET last_seen_at = now() WHERE id = $1`,
    [id],
  );
}

export async function getRiderCapacityAndLoad(id: string) {
  const res = await query(
    `SELECT capacity, active_load, status FROM riders WHERE id = $1`,
    [id],
  );
  return res.rows[0] ?? null;
}

export async function incrementActiveLoad(id: string) {
  await query(`UPDATE riders SET active_load = active_load + 1 WHERE id = $1`, [id]);
}

export async function decrementActiveLoad(id: string) {
  await query(`UPDATE riders SET active_load = GREATEST(active_load - 1, 0) WHERE id = $1`, [id]);
}

export async function reconcileActiveLoad(id: string) {
  const res = await query(
    `UPDATE riders
     SET active_load = (
       SELECT COUNT(*) FROM offers o
       WHERE o.rider_id = riders.id AND o.status IN ('PENDING','ACCEPTED')
     )
     WHERE id = $1
     RETURNING id, active_load`,
    [id],
  );
  return res.rows[0] ?? null;
}

export async function reconcileAllActiveLoads() {
  await query(`
    UPDATE riders r
    SET active_load = COALESCE(sub.cnt, 0)
    FROM (
      SELECT rider_id, COUNT(*) AS cnt
      FROM offers
      WHERE status IN ('PENDING','ACCEPTED')
      GROUP BY rider_id
    ) sub
    WHERE r.id = sub.rider_id;
  `);
}

// --- Rider location (Postgres-backed, replaces Redis) ---
export async function upsertRiderLocation(riderId: string, lat: number, lng: number, ts: Date) {
  await query(
    `INSERT INTO rider_locations (rider_id, lat, lng, ts) VALUES ($1, $2, $3, $4)
     ON CONFLICT (rider_id) DO UPDATE SET lat = EXCLUDED.lat, lng = EXCLUDED.lng, ts = EXCLUDED.ts`,
    [riderId, lat, lng, ts],
  );
}

export async function getRiderLocationDb(riderId: string) {
  const res = await query(
    `SELECT lat, lng, ts FROM rider_locations WHERE rider_id = $1`,
    [riderId],
  );
  if (res.rowCount === 0) return null;
  const row = res.rows[0];
  return { lat: row.lat, lng: row.lng, ts: row.ts.getTime() };
}

// Nearest ONLINE riders within radius, ordered by haversine distance (computed in SQL).
export async function getNearbyRidersDb(
  lat: number,
  lng: number,
  radiusMeters: number,
  offlineAfterSeconds: number,
  limit = 20,
) {
  const res = await query(
    `SELECT id, lat, lng FROM (
       SELECT r.id, rl.lat, rl.lng,
              (2 * 6371000 * asin(sqrt(
                pow(sin(radians($1 - rl.lat) / 2), 2) +
                cos(radians(rl.lat)) * cos(radians($1)) * pow(sin(radians($2 - rl.lng) / 2), 2)
              ))) AS distance_m
       FROM rider_locations rl
       JOIN riders r ON r.id = rl.rider_id
       WHERE r.status = 'ONLINE'
         AND rl.ts > now() - ($3::text || ' seconds')::interval
     ) sub
     WHERE sub.distance_m <= $4
     ORDER BY sub.distance_m ASC
     LIMIT $5`,
    [lat, lng, String(offlineAfterSeconds), radiusMeters, limit],
  );
  return res.rows.map((row) => ({ id: row.id, lat: row.lat, lng: row.lng }));
}

export async function getActiveOrdersForRider(riderId: string) {
  const res = await query(
    `SELECT id FROM orders
     WHERE rider_id = $1 AND status IN ('READY','PICKED_UP')
     ORDER BY created_at ASC`,
    [riderId],
  );
  return res.rows.map((r) => r.id as string);
}

export async function getTriedRidersDb(orderId: string) {
  const res = await query(`SELECT rider_id FROM order_tried_riders WHERE order_id = $1`, [orderId]);
  return res.rows.map((r) => r.rider_id as string);
}

export async function addTriedRiderDb(orderId: string, riderId: string) {
  await query(
    `INSERT INTO order_tried_riders (order_id, rider_id) VALUES ($1, $2)
     ON CONFLICT DO NOTHING`,
    [orderId, riderId],
  );
}

export async function getStaleRiderIdsDb(offlineAfterSeconds: number) {
  const res = await query(
    `SELECT id FROM riders
     WHERE status = 'ONLINE'
AND (last_seen_at IS NULL OR last_seen_at < now() - ($1::text || ' seconds')::interval)`,
     [String(offlineAfterSeconds)],
  );
  return res.rows.map((r) => r.id as string);
}
