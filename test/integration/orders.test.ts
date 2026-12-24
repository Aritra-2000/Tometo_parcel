import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../../src/server";
import {
  createActors, pingRider, signAndPay, createOrder, transition, resetDb, ensureSchema, closeAll, waitFor,
} from "../helpers";

describe("orders integration", () => {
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

  it("creates an order and computes total server-side", async () => {
    const actors = await createActors({ riders: 1, restaurants: 1, customers: 1 });
    const customer = actors.customers[0];
    const restaurant = actors.restaurants[0];
    const resp = await createOrder(
      customer.token,
      restaurant.id,
      [{ name: "Margherita", price: 299, qty: 2 }],
      { lat: 12.98, lng: 77.6 },
      "key_create_1",
    );
    expect(resp.status).toBe(201);
    expect(resp.body.status).toBe("PLACED");
    expect(Number(resp.body.total)).toBe(598);
  });

  it("returns the original order on idempotent replay and rejects same key different body", async () => {
    const actors = await createActors({ riders: 1, restaurants: 1, customers: 1 });
    const customer = actors.customers[0];
    const restaurant = actors.restaurants[0];
    const body = {
      restaurant_id: restaurant.id,
      items: [{ name: "Pizza", price: 100, qty: 1 }],
      delivery: { lat: 13, lng: 77.7 },
    };
    const first = await request(app).post("/api/orders").set("Authorization", `Bearer ${customer.token}`).set("Idempotency-Key", "idem_x").send(body);
    expect(first.status).toBe(201);
    const replay = await request(app).post("/api/orders").set("Authorization", `Bearer ${customer.token}`).set("Idempotency-Key", "idem_x").send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(first.body.id);

    const conflict = await request(app).post("/api/orders").set("Authorization", `Bearer ${customer.token}`).set("Idempotency-Key", "idem_x").send({ ...body, items: [{ name: "Other", price: 1, qty: 1 }] });
    expect(conflict.status).toBe(422);
    expect(conflict.body.error.code).toBe("IDEMPOTENCY_CONFLICT");
  });

  it("blocks ACCEPT before payment with PAYMENT_REQUIRED", async () => {
    const actors = await createActors({ riders: 1, restaurants: 1, customers: 1 });
    const customer = actors.customers[0];
    const restaurant = actors.restaurants[0];
    const order = await createOrder(customer.token, restaurant.id, [{ name: "A", price: 100, qty: 1 }], { lat: 13, lng: 77.7 }, "pay_gate_1");
    expect(order.status).toBe(201);
    const acc = await transition(restaurant.token, order.body.id, "ACCEPTED");
    expect(acc.status).toBe(409);
    expect(acc.body.error.code).toBe("PAYMENT_REQUIRED");
  });

  it("full happy path with payment, dispatch, accept, pickup, deliver", async () => {
    const actors = await createActors({ riders: 1, restaurants: 1, customers: 1 });
    const customer = actors.customers[0];
    const restaurant = actors.restaurants[0];
    const rider = actors.riders[0];

    // ping rider to go online
    await pingRider(rider.id, rider.token, 12.97, 77.59);

    const order = await createOrder(customer.token, restaurant.id, [{ name: "Burger", price: 200, qty: 1 }], { lat: 12.98, lng: 77.6 }, "happy_1");
    const orderId = order.body.id;
    const total = Number(order.body.total);

    // pay
    const pay = await signAndPay(orderId, total);
    expect(pay.status).toBe(200);
    expect(pay.body.paid).toBe(true);

    // accept
    let acc = await transition(restaurant.token, orderId, "ACCEPTED");
    expect(acc.status).toBe(200);
    expect(acc.body.status).toBe("ACCEPTED");

    // ready -> dispatch (dispatch via worker job in prod; call core directly here deterministically)
    const ready = await transition(restaurant.token, orderId, "READY");
    expect(ready.status).toBe(200);
    const { runDispatch } = await import("../../src/modules/dispatch/service");
    await runDispatch(orderId);

    // wait for offer
    const offered = await waitFor(async () => {
      const offers = await pollOffersFor(rider.token, rider.id);
      return offers.length > 0;
    });
    expect(offered).toBe(true);

    const offers = await pollOffersFor(rider.token, rider.id);
    expect(offers.length).toBe(1);
    const offerId = offers[0].offer_id;

    // accept offer
    const accept = await acceptOfferFor(rider.token, rider.id, offerId);
    expect(accept.status).toBe(200);
    expect(accept.body.riderId).toBe(rider.id);

    // pickup (rider)
    const picked = await transition(rider.token, orderId, "PICKED_UP");
    expect(picked.status).toBe(200);
    expect(picked.body.status).toBe("PICKED_UP");

    // deliver (rider)
    const delivered = await transition(rider.token, orderId, "DELIVERED");
    expect(delivered.status).toBe(200);
    expect(delivered.body.status).toBe("DELIVERED");

    // payment status paid + rider assigned
    const got = await request(app).get(`/api/orders/${orderId}`).set("Authorization", `Bearer ${customer.token}`);
    expect(got.body.payment_status).toBe("PAID");
    expect(got.body.rider_id).toBe(rider.id);
  });

  it("enforces role ownership: other customer cannot GET order (403)", async () => {
    const actors = await createActors({ riders: 1, restaurants: 1, customers: 2 });
    const c1 = actors.customers[0];
    const c2 = actors.customers[1];
    const restaurant = actors.restaurants[0];
    const order = await createOrder(c1.token, restaurant.id, [{ name: "X", price: 100, qty: 1 }], { lat: 13, lng: 77.7 }, "role_1");
    const got = await request(app).get(`/api/orders/${order.body.id}`).set("Authorization", `Bearer ${c2.token}`);
    expect(got.status).toBe(403);
  });

  it("rejects missing idempotency key (400 VALIDATION_ERROR)", async () => {
    const actors = await createActors({ riders: 1, restaurants: 1, customers: 1 });
    const resp = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${actors.customers[0].token}`)
      .send({ restaurant_id: actors.restaurants[0].id, items: [{ name: "A", price: 100, qty: 1 }], delivery: { lat: 13, lng: 77.7 } });
    expect(resp.status).toBe(400);
    expect(resp.body.error.code).toBe("VALIDATION_ERROR");
  });
});

async function pollOffersFor(token: string, riderId: string) {
  const resp = await request(app).get(`/api/riders/${riderId}/offers`).set("Authorization", `Bearer ${token}`);
  return resp.body?.offers ?? [];
}

async function acceptOfferFor(token: string, riderId: string, offerId: string) {
  return request(app).post(`/api/riders/${riderId}/offers/${offerId}/accept`).set("Authorization", `Bearer ${token}`);
}
