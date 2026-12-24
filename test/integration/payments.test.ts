import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../../src/server";
import { createActors, signAndPay, resetDb, ensureSchema, closeAll, signWebhook } from "../helpers";

describe("payments webhook", () => {
  beforeAll(async () => {
    await ensureSchema();
    await resetDb();
  });
  afterAll(async () => {
    await closeAll();
  });

  async function makePaidOrder() {
    const actors = await createActors({ riders: 1, restaurants: 1, customers: 1 });
    const order = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${actors.customers[0].token}`)
      .set("Idempotency-Key", `pay_${Math.random()}`)
      .send({ restaurant_id: actors.restaurants[0].id, items: [{ name: "A", price: 100, qty: 1 }], delivery: { lat: 13, lng: 77.7 } });
    return { orderId: order.body.id, total: Number(order.body.total) };
  }

  it("valid webhook marks order PAID", async () => {
    const { orderId, total } = await makePaidOrder();
    const resp = await signAndPay(orderId, total);
    expect(resp.status).toBe(200);
    expect(resp.body.paid).toBe(true);
  });

  it("rejects forged signature with 401 INVALID_SIGNATURE", async () => {
    const { orderId, total } = await makePaidOrder();
    const body = JSON.stringify({ id: "evt_forge", type: "payment.succeeded", data: { order_id: orderId, amount: total } });
    const headers = signWebhook(body, "wrong-secret");
    const resp = await request(app).post("/api/payments/webhook").set(headers).send(body);
    expect(resp.status).toBe(401);
    expect(resp.body.error.code).toBe("INVALID_SIGNATURE");
  });

  it("rejects stale timestamp with 400 STALE_WEBHOOK", async () => {
    const { orderId, total } = await makePaidOrder();
    const body = JSON.stringify({ id: "evt_stale", type: "payment.succeeded", data: { order_id: orderId, amount: total } });
    const oldT = Math.floor(Date.now() / 1000) - 3600;
    const headers = signWebhook(body, "whsec_aiopen_r2_test", oldT);
    const resp = await request(app).post("/api/payments/webhook").set(headers).send(body);
    expect(resp.status).toBe(400);
    expect(resp.body.error.code).toBe("STALE_WEBHOOK");
  });

  it("rejects wrong amount with 400", async () => {
    const { orderId } = await makePaidOrder();
    const resp = await signAndPay(orderId, 1); // wrong amount
    expect(resp.status).toBe(400);
  });

  it("replays duplicate event id -> 200 duplicate, no second effect", async () => {
    const { orderId, total } = await makePaidOrder();
    const body = JSON.stringify({ id: "evt_dup", type: "payment.succeeded", data: { order_id: orderId, amount: total } });
    const headers = signWebhook(body);
    const first = await request(app).post("/api/payments/webhook").set(headers).send(body);
    expect(first.status).toBe(200);
    const second = await request(app).post("/api/payments/webhook").set(headers).send(body);
    expect(second.status).toBe(200);
    expect(second.body.duplicate).toBe(true);
  });
});
