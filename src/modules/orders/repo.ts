import { query, transaction } from "../../db";
import { AppError, ErrorCodes } from "../../common/errors";
import type { CreateOrderInput } from "./schemas";

export async function createOrderRepo(
  customerId: string,
  restaurantId: string,
  items: CreateOrderInput["items"],
  delivery: CreateOrderInput["delivery"],
  idempotencyKey: string,
  requestHash: string,
) {
  return transaction(async (client) => {
    const total = items.reduce((sum, it) => sum + it.price * it.qty, 0);

    const restRes = await client.query(
      `SELECT lat, lng FROM restaurants WHERE id = $1`,
      [restaurantId],
    );
    if (restRes.rowCount === 0) {
      throw new AppError(404, ErrorCodes.NOT_FOUND, "Restaurant not found");
    }
    const pickupLat = restRes.rows[0].lat;
    const pickupLng = restRes.rows[0].lng;

    // Acquire idempotency key first so a concurrent duplicate never leaves an orphan order.
    const lockRes = await client.query(
      `INSERT INTO idempotency_keys (user_id, key, request_hash, response)
       VALUES ($1, $2, $3, '{}')
       ON CONFLICT (user_id, key) DO NOTHING
       RETURNING request_hash`,
      [customerId, idempotencyKey, requestHash],
    );

    if (lockRes.rowCount === 0) {
      return { order: null, inserted: false };
    }

    const orderRes = await client.query(
      `INSERT INTO orders (customer_id, restaurant_id, status, payment_status, total, items, pickup_lat, pickup_lng, drop_lat, drop_lng)
       VALUES ($1,$2,'PLACED','PENDING',$3,$4,$5,$6,$7,$8)
       RETURNING id, customer_id, restaurant_id, status, payment_status, total, items, pickup_lat, pickup_lng, drop_lat, drop_lng, rider_id, created_at`,
      [
        customerId,
        restaurantId,
        total,
        JSON.stringify(items),
        pickupLat,
        pickupLng,
        delivery.lat,
        delivery.lng,
      ],
    );

    const order = orderRes.rows[0];

    await client.query(
      `INSERT INTO order_events (order_id, type, payload)
       VALUES ($1,'order_created',$2)`,
      [order.id, JSON.stringify({ total, restaurant_id: restaurantId })],
    );

    await client.query(
      `UPDATE idempotency_keys SET order_id = $1, response = $2
       WHERE user_id = $3 AND key = $4`,
      [order.id, JSON.stringify(order), customerId, idempotencyKey],
    );

    return { order, inserted: true };
  });
}

export async function findExistingIdempotency(
  userId: string,
  key: string,
) {
  const res = await query(
    `SELECT request_hash, order_id, response FROM idempotency_keys WHERE user_id = $1 AND key = $2`,
    [userId, key],
  );
  return res.rows[0] ?? null;
}

export async function getOrder(id: string) {
  const res = await query(
    `SELECT id, customer_id, restaurant_id, status, payment_status, total, items, pickup_lat, pickup_lng, drop_lat, drop_lng, rider_id, delay_reason, created_at, updated_at, ready_at, picked_up_at, delivered_at
     FROM orders WHERE id = $1`,
    [id],
  );
  return res.rows[0] ?? null;
}

export async function updateOrderStatus(id: string, from: string, to: string) {
  const res = await query(
    `UPDATE orders SET status = $1, updated_at = now()
     WHERE id = $2 AND status = $3
     RETURNING id, customer_id, restaurant_id, status, payment_status, total, items, pickup_lat, pickup_lng, drop_lat, drop_lng, rider_id, created_at, updated_at`,
    [to, id, from],
  );
  return res.rows[0] ?? null;
}

export async function writeOrderEvent(orderId: string, type: string, payload: Record<string, unknown>) {
  await query(
    `INSERT INTO order_events (order_id, type, payload) VALUES ($1, $2, $3)`,
    [orderId, type, JSON.stringify(payload)],
  );
}

export async function setOrderTimestamps(id: string, fields: Record<string, string>) {
  const keys = Object.keys(fields);
  const values = Object.values(fields);
  const setClause = keys.map((k, i) => `${k} = $${i + 2}`).join(", ");
  await query(
    `UPDATE orders SET updated_at = now(), ${setClause} WHERE id = $1`,
    [id, ...values],
  );
}

export async function listOrdersForCustomer(customerId: string) {
  const res = await query(
    `SELECT id, status, total, payment_status, rider_id, created_at FROM orders WHERE customer_id = $1 ORDER BY created_at DESC`,
    [customerId],
  );
  return res.rows;
}

export async function listAllOrders() {
  const res = await query(
    `SELECT id, customer_id, restaurant_id, status, total, payment_status, rider_id, created_at FROM orders ORDER BY created_at DESC LIMIT 100`,
  );
  return res.rows;
}
