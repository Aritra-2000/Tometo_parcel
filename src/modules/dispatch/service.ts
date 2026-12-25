import { query } from "../../db";
import { config } from "../../config";
import * as dispatchRepo from "./repo";
import { getNearbyRiders } from "../riders/service";
import { AppError, ErrorCodes } from "../../common/errors";
import { enqueueDispatch, enqueueOfferExpiry, cancelOfferExpiry } from "../../queue";
import { publishTracking } from "../../common/tracking";

export async function runDispatch(orderId: string): Promise<{ dispatched: boolean; reason?: string }> {
  const order = await dispatchRepo.getReadyOrder(orderId);
  if (!order) {
    return { dispatched: false, reason: "not_found" };
  }
  if (order.status !== "READY" || order.rider_id !== null) {
    return { dispatched: false, reason: "not_ready_or_assigned" };
  }
  if (await dispatchRepo.hasLiveOffer(orderId)) {
    return { dispatched: true };
  }

  const tried = await dispatchRepo.getTriedRiders(orderId);

  let candidates: Array<{ id: string; lat: number; lng: number }> = [];
  try {
    candidates = await getNearbyRiders(
      order.pickup_lat,
      order.pickup_lng,
      config.dispatchRadiusMeters,
    );
  } catch {
    candidates = [];
  }

  candidates = candidates.filter((c) => !tried.includes(c.id));

  for (const rider of candidates) {
    let offer: any = null;
    try {
      offer = await dispatchRepo.reserveSlotAndCreateOffer(order.id, rider.id, config.offerTtlSeconds);
    } catch (err: any) {
      if (err?.code === "23505") {
        // Another dispatch call already created a live offer for this order.
        return { dispatched: true };
      }
      throw err;
    }
    if (offer) {
      // Side effects only after DB commit succeeds
      enqueueOfferExpiry(offer.id, config.offerTtlSeconds * 1000);
      publishTracking(order.id, {
        type: "offer_created",
        order_id: order.id,
        offer_id: offer.id,
        rider_id: rider.id,
      });
      return { dispatched: true };
    }
  }

  return { dispatched: false, reason: "no_available_rider" };
}

export async function getRiderOffers(riderId: string, callerId: string, callerRole: string) {
  if (callerRole !== "admin" && callerId !== riderId) {
    throw new AppError(403, ErrorCodes.FORBIDDEN, "Riders can only view their own offers");
  }
  return dispatchRepo.getPendingOffersForRider(riderId);
}

export async function handleAcceptOffer(
  offerId: string,
  riderId: string,
  callerId: string,
  callerRole: string,
) {
  if (callerRole !== "admin" && callerId !== riderId) {
    throw new AppError(403, ErrorCodes.FORBIDDEN, "Riders can only accept their own offers");
  }
  try {
    const result = await dispatchRepo.acceptOffer(offerId, riderId);
    cancelOfferExpiry(offerId);
    publishTracking(result.orderId, {
      type: "rider_assigned",
      order_id: result.orderId,
      rider_id: riderId,
      offer_id: result.offerId,
    });
    return result;
  } catch (err: any) {
    if (err.message === "NOT_FOUND") {
      throw new AppError(404, ErrorCodes.NOT_FOUND, "Offer not found");
    }
    if (err.message === "OFFER_TAKEN") {
      throw new AppError(409, ErrorCodes.OFFER_TAKEN, "Offer already taken");
    }
    if (err.message === "OFFER_EXPIRED") {
      throw new AppError(409, ErrorCodes.OFFER_EXPIRED, "Offer has expired");
    }
    throw err;
  }
}

export async function expireOffer(offerId: string) {
  return dispatchRepo.expireOffer(offerId);
}

export async function sweepExpiredOffers() {
  const res = await query(
    `SELECT id FROM offers WHERE status = 'PENDING' AND expires_at < now()`,
  );
  for (const row of res.rows) {
    await dispatchRepo.expireOffer(row.id);
  }
  return res.rowCount ?? 0;
}

export async function sweepReadyUnassigned() {
  const orderIds = await dispatchRepo.getOrdersNeedingRedispatch();
  let enqueued = 0;
  for (const orderId of orderIds) {
    // Skip orders already waiting in the queue (retries in progress),
    // so the count only reflects newly dispatched orders.
    if (enqueueDispatch(orderId, 0)) enqueued++;
  }
  return enqueued;
}
