import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  createActors, pingRider, signAndPay, createOrder, transition, resetDb, ensureSchema, closeAll, waitFor, pollOffersFor,
} from "../helpers";
import { query } from "../../src/db";
import { sweepOfflineRidersNow } from "../../src/worker";
import { runDispatch } from "../../src/modules/dispatch/service";

describe("offline rider sweeper", () => {
  beforeAll(async () => {
    await ensureSchema();
    await resetDb();
    await import("../../src/worker").then((m) => m.startWorker());
  });
  afterAll(async () => {
    await closeAll();
  });

  it("silent rider goes OFFLINE and pending offers are re-dispatched to another rider", async () => {
    const actors = await createActors({ riders: 2, restaurants: 1, customers: 1, rider_capacity: 2 });
    const customer = actors.customers[0];
    const restaurant = actors.restaurants[0];
    const r1 = actors.riders[0];
    const r2 = actors.riders[1];

    // both online near pickup
    await pingRider(r1.id, r1.token, 12.97, 77.59);
    await pingRider(r2.id, r2.token, 12.971, 77.59);

    const order = await createOrder(customer.token, restaurant.id, [{ name: "X", price: 100, qty: 1 }], { lat: 12.97, lng: 77.59 }, "offline_1");
    const orderId = order.body.id;
    await signAndPay(orderId, Number(order.body.total));
    await transition(restaurant.token, orderId, "ACCEPTED");
    await transition(restaurant.token, orderId, "READY");

    await runDispatch(orderId);

    const offered = await waitFor(async () => {
      const o1 = await pollOffersFor(r1.token, r1.id);
      const o2 = await pollOffersFor(r2.token, r2.id);
      return o1.length + o2.length > 0;
    }, 8000);
    expect(offered).toBe(true);

    const o1 = await pollOffersFor(r1.token, r1.id);
    const rWithOffer = o1.length > 0 ? r1 : r2;
    const rOther = rWithOffer.id === r1.id ? r2 : r1;

    // Simulate silence by stamping the rider's location/last-seen as old in Postgres
    await query(
      `UPDATE rider_locations SET ts = now() - interval '120 seconds' WHERE rider_id = $1`,
      [rWithOffer.id],
    );
    await query(
      `UPDATE riders SET last_seen_at = now() - interval '120 seconds' WHERE id = $1`,
      [rWithOffer.id],
    );

    await sweepOfflineRidersNow();
    await runDispatch(orderId);

    const riderRes = await query(`SELECT status FROM riders WHERE id=$1`, [rWithOffer.id]);
    expect(riderRes.rows[0].status).toBe("OFFLINE");

    const otherOffers = await waitFor(async () => (await pollOffersFor(rOther.token, rOther.id)).length > 0, 8000);
    expect(otherOffers).toBe(true);
    const otherOffersList = await pollOffersFor(rOther.token, rOther.id);
    expect(otherOffersList.length).toBeGreaterThan(0);
  });
});
