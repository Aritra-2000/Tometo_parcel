import { query, transaction } from "../../db";
import { addTriedRiderDb, getTriedRidersDb } from "../riders/repo";

export async function getReadyOrder(orderId: string) {
  const res = await query(
    `SELECT id, customer_id, restaurant_id, status, rider_id, pickup_lat, pickup_lng, total
     FROM orders WHERE id = $1`,
    [orderId],
  );
  return res.rows[0] ?? null;
}

export async function hasLiveOffer(orderId: string) {
  const res = await query(
    `SELECT 1 FROM offers WHERE order_id = $1 AND status IN ('PENDING','ACCEPTED') LIMIT 1`,
    [orderId],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function getRiderPendingOfferCount(riderId: string) {
  const res = await query(
    `SELECT COUNT(*) AS cnt FROM offers WHERE rider_id = $1 AND status = 'PENDING'`,
    [riderId],
  );
  return Number(res.rows[0].cnt);
}

export async function reserveSlotAndCreateOffer(orderId: string, riderId: string, ttlSeconds: number) {
  return transaction(async (client) => {
    const riderRes = await client.query(
      `UPDATE riders
       SET active_load = active_load + 1
       WHERE id = $1 AND status = 'ONLINE' AND active_load < capacity
       RETURNING id`,
      [riderId],
    );
    if (riderRes.rowCount === 0) return null;

    const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
    const offerRes = await client.query(
      `INSERT INTO offers (id, order_id, rider_id, status, expires_at)
       VALUES (gen_random_uuid(), $1, $2, 'PENDING', $3)
       RETURNING id, order_id, rider_id, status, expires_at`,
      [orderId, riderId, expiresAt],
    );
    const offer = offerRes.rows[0];

    await client.query(
      `INSERT INTO order_events (order_id, type, payload)
       VALUES ($1, 'offer_created', $2)`,
      [orderId, JSON.stringify({ offer_id: offer.id, rider_id: riderId })],
    );

    return offer;
  });
}

export async function getPendingOffersForRider(riderId: string) {
  const res = await query(
    `SELECT id AS offer_id, order_id, expires_at
     FROM offers
     WHERE rider_id = $1 AND status = 'PENDING' AND expires_at > now()
     ORDER BY created_at ASC`,
    [riderId],
  );
  return res.rows;
}

export async function acceptOffer(offerId: string, riderId: string) {
  return transaction(async (client) => {
    const offerRes = await client.query(
      `UPDATE offers SET status = 'ACCEPTED'
       WHERE id = $1 AND rider_id = $2 AND status = 'PENDING' AND expires_at > now()
       RETURNING order_id`,
      [offerId, riderId],
    );
    if (offerRes.rowCount === 0) {
      const existing = await client.query(
        `SELECT status, expires_at, rider_id FROM offers WHERE id = $1`,
        [offerId],
      );
      if (existing.rowCount === 0) {
        throw new Error("NOT_FOUND");
      }
      const row = existing.rows[0];
      if (row.status !== "PENDING") throw new Error("OFFER_TAKEN");
      throw new Error("OFFER_EXPIRED");
    }

    const orderId = offerRes.rows[0].order_id;

    const orderRes = await client.query(
      `UPDATE orders SET rider_id = $1, updated_at = now()
       WHERE id = $2 AND rider_id IS NULL AND status = 'READY'
       RETURNING id`,
      [riderId, orderId],
    );
    if (orderRes.rowCount === 0) {
      // Throw to let transaction() roll back once.
      throw new Error("OFFER_TAKEN");
    }

    await client.query(
      `INSERT INTO order_events (order_id, type, payload)
       VALUES ($1, 'rider_assigned', $2)`,
      [orderId, JSON.stringify({ rider_id: riderId, offer_id: offerId })],
    );

    return { orderId, riderId, offerId };
  });
}

export async function expireOffer(offerId: string) {
  const res = await query(
    `UPDATE offers SET status = 'EXPIRED'
     WHERE id = $1 AND status = 'PENDING'
     RETURNING rider_id, order_id`,
    [offerId],
  );
  if (res.rowCount === 0) return null;
  const { rider_id, order_id } = res.rows[0];

  await query(
    `UPDATE riders SET active_load = GREATEST(active_load - 1, 0) WHERE id = $1`,
    [rider_id],
  );

  await query(
    `INSERT INTO order_events (order_id, type, payload)
     VALUES ($1, 'offer_expired', $2)`,
    [order_id, JSON.stringify({ offer_id: offerId, rider_id })],
  );

  await addTriedRiderDb(order_id, rider_id);

  return { rider_id, order_id };
}

export async function cancelOffersForOrder(orderId: string) {
  const res = await query(
    `UPDATE offers SET status = 'CANCELLED'
     WHERE order_id = $1 AND status = 'PENDING'
     RETURNING rider_id`,
    [orderId],
  );
  for (const row of res.rows) {
    await query(
      `UPDATE riders SET active_load = GREATEST(active_load - 1, 0) WHERE id = $1`,
      [row.rider_id],
    );
  }
  return res.rows;
}

export async function getReadyUnassignedOrders() {
  const res = await query(
    `SELECT id FROM orders
     WHERE status = 'READY' AND rider_id IS NULL
     ORDER BY created_at ASC`,
  );
  return res.rows.map((r) => r.id);
}

export async function getOrdersNeedingRedispatch() {
  const res = await query(
    `SELECT o.id FROM orders o
     WHERE o.status = 'READY' AND o.rider_id IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM offers of2 WHERE of2.order_id = o.id AND of2.status IN ('PENDING','ACCEPTED')
       )
     ORDER BY o.created_at ASC`,
  );
  return res.rows.map((r) => r.id);
}

// Active orders are derived from orders.rider_id (no separate store).
export async function getTriedRiders(orderId: string) {
  return getTriedRidersDb(orderId);
}
