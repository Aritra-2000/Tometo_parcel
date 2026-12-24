import { query } from "../../db";
import type { WebhookBody } from "./schemas";

export async function recordPaymentEvent(
  eventId: string,
  orderId: string,
  amount: number,
) {
  const res = await query(
    `INSERT INTO payment_events (id, order_id, amount)
     VALUES ($1, $2, $3)
     ON CONFLICT (id) DO NOTHING
     RETURNING id`,
    [eventId, orderId, amount],
  );
  return res.rows[0] ?? null;
}

export async function getOrderForPayment(orderId: string) {
  const res = await query(
    `SELECT id, payment_status, total FROM orders WHERE id = $1`,
    [orderId],
  );
  return res.rows[0] ?? null;
}

export async function markOrderPaid(orderId: string) {
  const res = await query(
    `UPDATE orders SET payment_status = 'PAID', updated_at = now()
     WHERE id = $1 AND payment_status = 'PENDING'
     RETURNING id`,
    [orderId],
  );
  return res.rows[0] ?? null;
}
