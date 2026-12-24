import { config } from "../../config";
import * as ridersRepo from "./repo";
import { publishTracking } from "../../common/tracking";
import { AppError, ErrorCodes } from "../../common/errors";

export async function ingestLocation(
  riderId: string,
  callerId: string,
  callerRole: string,
  input: { lat: number; lng: number; ts?: number },
) {
  if (callerRole !== "admin" && callerId !== riderId) {
    throw new AppError(403, ErrorCodes.FORBIDDEN, "Riders can only update their own location");
  }

  const now = input.ts ? new Date(input.ts) : new Date();
  await ridersRepo.upsertRiderLocation(riderId, input.lat, input.lng, now);

  // First ping flips rider to ONLINE (only on state change); last_seen_at updates every ping.
  const flipped = await ridersRepo.setRiderOnline(riderId);
  await ridersRepo.setRiderLastSeen(riderId);
  if (flipped) {
    // no-op, kept for clarity
  }

  // If rider has active orders, push live location events to SSE subscribers
  const activeOrders = await ridersRepo.getActiveOrdersForRider(riderId);
  for (const orderId of activeOrders) {
    publishTracking(orderId, {
      type: "location",
      order_id: orderId,
      lat: input.lat,
      lng: input.lng,
      ts: now.getTime(),
    });
  }

  return { status: flipped ? "online" : "already_online" };
}

export async function getRiderLocation(riderId: string) {
  return ridersRepo.getRiderLocationDb(riderId);
}

export async function getNearbyRiders(lat: number, lng: number, radiusMeters: number) {
  return ridersRepo.getNearbyRidersDb(
    lat,
    lng,
    radiusMeters,
    config.riderOfflineAfterSeconds,
    20,
  );
}

export async function markRiderSeen(riderId: string) {
  const loc = await ridersRepo.getRiderLocationDb(riderId);
  if (loc) {
    await ridersRepo.upsertRiderLocation(riderId, loc.lat, loc.lng, new Date());
  }
  await ridersRepo.setRiderLastSeen(riderId);
}
