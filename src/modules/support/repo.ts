import { query } from "../../db";
import { DELAY_REASONS } from "./schemas";

export async function getOrderSupport(orderId: string) {
  const res = await query(
    `SELECT id, status, payment_status, total, created_at, updated_at, ready_at, picked_up_at, delivered_at, rider_id, delay_reason
     FROM orders WHERE id = $1`,
    [orderId],
  );
  return res.rows[0] ?? null;
}

export async function getOrderTimeline(orderId: string) {
  const res = await query(
    `SELECT id, type, payload, at FROM order_events WHERE order_id = $1 ORDER BY at ASC`,
    [orderId],
  );
  return res.rows;
}

export async function classifyDelay(orderId: string): Promise<string> {
  const order = await getOrderSupport(orderId);
  if (!order) return "UNKNOWN";

  if (order.payment_status === "PENDING" && order.status === "PLACED") {
    return "PAYMENT_DELAY";
  }
  if (order.delay_reason && DELAY_REASONS.includes(order.delay_reason as any)) {
    return order.delay_reason;
  }

  const timeline = await getOrderTimeline(orderId);
  const events = timeline.map((e) => ({ type: e.type, at: e.at as string, payload: e.payload }));

  const eventAt = (type: string) => {
    const e = events.find((x) => x.type === type);
    return e ? new Date(e.at).getTime() : null;
  };

  const created = new Date(order.created_at).getTime();
  const acceptedAt = eventAt("order_accepted") ?? eventAt("order_accept") ?? null;
  const readyAt = eventAt("order_ready") ?? null;
  const pickedUpAt = eventAt("order_picked_up") ?? null;

  const now = Date.now();

  // Payment delay: order created, still PENDING, and ACCEPTED not done
  if (order.payment_status === "PENDING" && !acceptedAt && !readyAt) {
    if (now - created > 600_000) return "PAYMENT_DELAY";
  }

  // Restaurant prep delay: ACCEPTED -> READY gap long
  if (acceptedAt && readyAt) {
    const gap = readyAt - acceptedAt;
    if (gap > 600_000) return "RESTAURANT_PREP_DELAY";
  }

  // No rider available: READY -> assignment long (rider_id set or PICKED_UP later)
  if (readyAt) {
    const assignAt = pickedUpAt ?? (order.rider_id ? eventAt("rider_assigned") ?? eventAt("order_rider_assigned") ?? null : null);
    if (!assignAt && now - readyAt > 300_000) return "NO_RIDER_AVAILABLE";
    if (assignAt) {
      const gap = assignAt - readyAt;
      if (gap > 300_000 && !pickedUpAt) return "NO_RIDER_AVAILABLE";
    }
  }

  // Rider slow: PICKED_UP -> now beyond ETA
  if (pickedUpAt && order.status !== "DELIVERED") {
    const gap = now - pickedUpAt;
    if (gap > 1200_000) return "RIDER_SLOW_OR_ROUTE";
  }

  if (order.status === "DELIVERED" || order.status === "CANCELLED") {
    return "NOT_DELAYED";
  }

  if (!order.rider_id && order.status === "READY" && readyAt && now - readyAt <= 300_000) {
    return "UNKNOWN";
  }

  return "NOT_DELAYED";
}
