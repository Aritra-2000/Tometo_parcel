import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import {
  createActors, pingRider, signAndPay, createOrder, transition, resetDb, ensureSchema, closeAll, waitFor, pollOffersFor, acceptOfferFor,
} from "../helpers";
import { query } from "../../src/db";
import { runDispatch } from "../../src/modules/dispatch/service";

describe("dispatch race", () => {
  beforeAll(async () => {
    await ensureSchema();
    await resetDb();
    await import("../../src/worker").then((m) => m.startWorker());
  });
  beforeEach(async () => {
    await resetDb();
  });
  afterAll(async () => {
    await closeAll();
  });

  it("50 concurrent dispatches yield exactly one offer", async () => {
    const actors = await createActors({ riders: 3, restaurants: 1, customers: 1, rider_capacity: 2 });
    const customer = actors.customers[0];
    const restaurant = actors.restaurants[0];
    const rider = actors.riders[0];
    await pingRider(rider.id, rider.token, 12.97, 77.59);

    const order = await createOrder(customer.token, restaurant.id, [{ name: "X", price: 100, qty: 1 }], { lat: 12.97, lng: 77.59 }, "race_1");
    const orderId = order.body.id;
    await signAndPay(orderId, Number(order.body.total));
    await transition(restaurant.token, orderId, "ACCEPTED");
    await transition(restaurant.token, orderId, "READY");

    await Promise.all(Array.from({ length: 50 }, () => runDispatch(orderId)));

    const res = await query(
      `SELECT COUNT(*)::int AS c FROM offers WHERE order_id=$1 AND status IN ('PENDING','ACCEPTED')`,
      [orderId],
    );
    expect(res.rows[0].c).toBe(1);
  });

  it("capacity race: 1 rider capacity 2, 10 orders -> active_load <= 2 and <=2 offers", async () => {
    const actors = await createActors({ riders: 1, restaurants: 1, customers: 10, rider_capacity: 2 });
    const restaurant = actors.restaurants[0];
    const rider = actors.riders[0];
    await pingRider(rider.id, rider.token, 12.97, 77.59);

    const orderIds = await Promise.all(
      Array.from({ length: 10 }, async (_, i) => {
        const o = await createOrder(
          actors.customers[i].token,
          restaurant.id,
          [{ name: "F", price: 100, qty: 1 }],
          { lat: 12.97, lng: 77.59 },
          `cap_${i}`,
        );
        await signAndPay(o.body.id, Number(o.body.total));
        await transition(restaurant.token, o.body.id, "ACCEPTED");
        await transition(restaurant.token, o.body.id, "READY");
        return o.body.id as string;
      }),
    );

    await Promise.all(orderIds.map((id) => runDispatch(id)));

    await new Promise((r) => setTimeout(r, 300));

    const ridersRes = await query(`SELECT active_load, capacity FROM riders WHERE id=$1`, [rider.id]);
    expect(Number(ridersRes.rows[0].active_load)).toBeLessThanOrEqual(2);
    const offersRes = await query(
      `SELECT COUNT(*)::int AS c FROM offers WHERE rider_id=$1 AND status IN ('PENDING','ACCEPTED')`,
      [rider.id],
    );
    expect(Number(offersRes.rows[0].c)).toBeLessThanOrEqual(2);
  });

  it("double accept: same offer accepted twice in parallel -> one 200 one 409", async () => {
    const actors = await createActors({ riders: 2, restaurants: 1, customers: 1, rider_capacity: 2 });
    const customer = actors.customers[0];
    const restaurant = actors.restaurants[0];
    const rider = actors.riders[0];
    await pingRider(rider.id, rider.token, 12.97, 77.59);

    const order = await createOrder(customer.token, restaurant.id, [{ name: "X", price: 100, qty: 1 }], { lat: 12.97, lng: 77.59 }, "double_1");
    const orderId = order.body.id;
    await signAndPay(orderId, Number(order.body.total));
    await transition(restaurant.token, orderId, "ACCEPTED");
    await transition(restaurant.token, orderId, "READY");

    await runDispatch(orderId);

    const offers = await waitFor(async () => (await pollOffersFor(rider.token, rider.id)).length > 0, 15000);
    expect(offers).toBe(true);
    const offersList = await pollOffersFor(rider.token, rider.id);
    const offerId = offersList[0].offer_id;

    const results = await Promise.all([
      acceptOfferFor(rider.token, rider.id, offerId),
      acceptOfferFor(rider.token, rider.id, offerId),
    ]);
    const codes = results.map((r) => r.status).sort();
    expect(codes).toEqual([200, 409]);
  });
});
