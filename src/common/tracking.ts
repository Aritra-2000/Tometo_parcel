import { broadcastToOrder } from "./sse";

export function publishTracking(orderId: string, event: Record<string, unknown>) {
  const eventType = typeof event.type === "string" ? event.type : "message";
  broadcastToOrder(orderId, eventType, event);
}
