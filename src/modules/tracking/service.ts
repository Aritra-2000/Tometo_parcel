import { config } from "../../config";
import { query } from "../../db";
import { getRiderLocation } from "../riders/service";
import { haversineMeters } from "../../common/geo";

export { haversineMeters };

export function computeETA(
  phase: "to_restaurant" | "to_customer",
  riderLat: number,
  riderLng: number,
  pickupLat: number,
  pickupLng: number,
  dropLat: number,
  dropLng: number,
  prepTimeSeconds?: number,
): { eta_seconds: number; phase: string } {
  const speedKmph = config.riderAvgSpeedKmph;
  const roadFactor = 1.3;
  const speedMps = (speedKmph * 1000) / 3600; // m/s

  const distanceMeters =
    phase === "to_restaurant"
      ? haversineMeters(riderLat, riderLng, pickupLat, pickupLng)
      : haversineMeters(riderLat, riderLng, dropLat, dropLng);

  let eta = (distanceMeters / speedMps) * roadFactor;
  if (phase === "to_restaurant" && prepTimeSeconds) {
    eta += prepTimeSeconds;
  }
  eta = Math.max(eta, 30); // floor at 30s
  return { eta_seconds: Math.round(eta), phase };
}

export async function getSnapshotData(orderId: string) {
  const res = await query(
    `SELECT id, status, rider_id, pickup_lat, pickup_lng, drop_lat, drop_lng, ready_at
     FROM orders WHERE id = $1`,
    [orderId],
  );
  if (res.rowCount === 0) return null;
  const order = res.rows[0];

  let rider = null;
  let eta_seconds = null;
  let phase: string | null = null;

  if (order.rider_id) {
    const loc = await getRiderLocation(order.rider_id);
    if (loc) {
      rider = { lat: loc.lat, lng: loc.lng, ts: loc.ts };
      if (order.status === "READY") {
        const eta = computeETA(
          "to_restaurant",
          loc.lat, loc.lng,
          order.pickup_lat, order.pickup_lng,
          order.drop_lat, order.drop_lng,
        );
        eta_seconds = eta.eta_seconds;
        phase = eta.phase;
      } else if (order.status === "PICKED_UP") {
        const eta = computeETA(
          "to_customer",
          loc.lat, loc.lng,
          order.pickup_lat, order.pickup_lng,
          order.drop_lat, order.drop_lng,
        );
        eta_seconds = eta.eta_seconds;
        phase = eta.phase;
      }
    }
  }

  return {
    order_id: order.id,
    status: order.status,
    rider,
    eta_seconds,
    phase,
  };
}

export async function getOrderForTracking(orderId: string) {
  const res = await query(
    `SELECT id, customer_id, status, rider_id, pickup_lat, pickup_lng, drop_lat, drop_lng
     FROM orders WHERE id = $1`,
    [orderId],
  );
  return res.rows[0] ?? null;
}
