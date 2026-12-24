import type { TransitionStatusInput, CreateOrderInput } from "./schemas";
import * as ordersRepo from "./repo";
import { AppError, ErrorCodes } from "../../common/errors";
import { enqueueDispatch } from "../../queue";
import { publishTracking } from "../../common/tracking";
import { query } from "../../db";
import { cancelOffersForOrder } from "../dispatch/repo";

export const STATUSES = [
  "PLACED",
  "ACCEPTED",
  "READY",
  "PICKED_UP",
  "DELIVERED",
  "CANCELLED",
] as const;

export type OrderStatus = (typeof STATUSES)[number];

// Transition table: from -> to -> allowed roles
const TRANSITIONS: Record<string, Record<string, string[]>> = {
  PLACED: {
    ACCEPTED: ["restaurant", "admin"],
    CANCELLED: ["customer", "restaurant", "admin"],
  },
  ACCEPTED: {
    READY: ["restaurant"],
    CANCELLED: ["customer", "restaurant", "admin"],
  },
  READY: {
    PICKED_UP: ["rider"],
    CANCELLED: ["restaurant", "admin"],
  },
  PICKED_UP: {
    DELIVERED: ["rider"],
  },
  DELIVERED: {},
  CANCELLED: {},
};

export function canTransition(from: string, to: string, role: string): boolean {
  const allowed = TRANSITIONS[from]?.[to];
  if (!allowed) return false;
  return allowed.includes(role);
}

export function computeTotal(items: CreateOrderInput["items"]): number {
  return items.reduce((sum, it) => sum + it.price * it.qty, 0);
}

export async function createOrder(
  userId: string,
  role: string,
  input: CreateOrderInput,
  idempotencyKey: string,
) {
  if (role !== "customer") {
    throw new AppError(403, ErrorCodes.FORBIDDEN, "Only customers can create orders");
  }

  const crypto = await import("crypto");
  const requestHash = crypto.createHash("sha256").update(JSON.stringify(input)).digest("hex");

  const existing = await ordersRepo.findExistingIdempotency(userId, idempotencyKey);
  if (existing) {
    if (existing.request_hash === requestHash) {
      const order = await ordersRepo.getOrder(existing.order_id);
      return { order, replay: true };
    }
    throw new AppError(422, ErrorCodes.IDEMPOTENCY_CONFLICT, "Same key with different body");
  }

  const { order, inserted } = await ordersRepo.createOrderRepo(
    userId,
    input.restaurant_id,
    input.items,
    input.delivery,
    idempotencyKey,
    requestHash,
  );

  if (!inserted) {
    const existing2 = await ordersRepo.findExistingIdempotency(userId, idempotencyKey);
    if (existing2 && existing2.request_hash === requestHash) {
      const order2 = await ordersRepo.getOrder(existing2.order_id);
      return { order: order2, replay: true };
    }
    throw new AppError(422, ErrorCodes.IDEMPOTENCY_CONFLICT, "Concurrent idempotency conflict");
  }

  return { order, replay: false };
}

export async function listOrdersService(userId: string, role: string) {
  if (role === "admin") {
    return ordersRepo.listAllOrders();
  }
  if (role === "customer") {
    return ordersRepo.listOrdersForCustomer(userId);
  }
  throw new AppError(403, ErrorCodes.FORBIDDEN, "Not authorized to list orders");
}

export async function getOrderService(orderId: string, userId: string, role: string) {
  const order = await ordersRepo.getOrder(orderId);
  if (!order) {
    throw new AppError(404, ErrorCodes.NOT_FOUND, "Order not found");
  }

  if (role === "admin") return order;
  if (role === "restaurant") {
    if (order.restaurant_id !== userId) {
      throw new AppError(403, ErrorCodes.FORBIDDEN, "Not your restaurant's order");
    }
    return order;
  }
  if (role === "customer") {
    if (order.customer_id !== userId) {
      throw new AppError(403, ErrorCodes.FORBIDDEN, "Not your order");
    }
    return order;
  }
  if (role === "rider") {
    if (!order.rider_id || order.rider_id !== userId) {
      throw new AppError(403, ErrorCodes.FORBIDDEN, "Not your assigned order");
    }
    return order;
  }
  throw new AppError(403, ErrorCodes.FORBIDDEN, "Not authorized");
}

export async function transitionOrder(
  orderId: string,
  userId: string,
  role: string,
  input: TransitionStatusInput,
) {
  const order = await ordersRepo.getOrder(orderId);
  if (!order) {
    throw new AppError(404, ErrorCodes.NOT_FOUND, "Order not found");
  }

  const from = order.status;
  const to = input.status;

  // Idempotent no-op: same status already applied
  if (from === to) {
    return order;
  }

  if (!canTransition(from, to, role)) {
    throw new AppError(409, ErrorCodes.ILLEGAL_TRANSITION, `Cannot move order from ${from} to ${to}`, {
      from, to, role,
    });
  }

  // Ownership checks
  if (role === "restaurant" && order.restaurant_id !== userId) {
    throw new AppError(403, ErrorCodes.FORBIDDEN, "Not your restaurant's order");
  }
  if (role === "customer" && order.customer_id !== userId) {
    throw new AppError(403, ErrorCodes.FORBIDDEN, "Not your order");
  }

  // PAYMENT_REQUIRED gate for PLACED -> ACCEPTED
  if (from === "PLACED" && to === "ACCEPTED") {
    if (order.payment_status !== "PAID") {
      throw new AppError(409, ErrorCodes.PAYMENT_REQUIRED, "Payment required before accepting order");
    }
  }

  // Only assigned rider can pick up or deliver
  if (to === "PICKED_UP" || to === "DELIVERED") {
    if (!order.rider_id || order.rider_id !== userId) {
      throw new AppError(409, ErrorCodes.ILLEGAL_TRANSITION, "Only the assigned rider can update this order");
    }
  }

  const updated = await ordersRepo.updateOrderStatus(orderId, from, to);
  if (!updated) {
    throw new AppError(409, ErrorCodes.ILLEGAL_TRANSITION, `Cannot move order from ${from} to ${to}`);
  }

  const now = new Date().toISOString();
  const tsFields: Record<string, string> = {};
  if (to === "READY") tsFields.ready_at = now;
  if (to === "PICKED_UP") tsFields.picked_up_at = now;
  if (to === "DELIVERED") tsFields.delivered_at = now;
  if (Object.keys(tsFields).length) {
    await ordersRepo.setOrderTimestamps(orderId, tsFields);
  }

  await ordersRepo.writeOrderEvent(orderId, `order_${to.toLowerCase()}`, {
    from, to, changed_by: userId, changed_by_role: role,
  });

  // Free rider capacity on completion or cancellation
  if (to === "DELIVERED" && order.rider_id) {
    await query(
      `UPDATE riders SET active_load = GREATEST(active_load - 1, 0) WHERE id = $1`,
      [order.rider_id],
    );
  }

  if (to === "CANCELLED") {
    await cancelOffersForOrder(orderId);
    if (order.rider_id) {
      await query(
      `UPDATE riders SET active_load = GREATEST(active_load - 1, 0) WHERE id = $1`,
      [order.rider_id],
    );
    }
  }

  publishTracking(orderId, { type: "status", order_id: orderId, status: to, at: now });

  if (to === "READY") {
    enqueueDispatch(orderId);
  }

  return ordersRepo.getOrder(orderId);
}
