import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../../src/server";
import {
  createActors, signAndPay, createOrder, transition, resetDb, ensureSchema, closeAll,
} from "../helpers";

describe("support/ask", () => {
  beforeAll(async () => {
    await ensureSchema();
    await resetDb();
    const { seedAdmin } = await import("../../src/modules/auth/service");
    await seedAdmin();
  });
  afterAll(async () => {
    await closeAll();
  });

  it("returns order_status matching DB and grounded answer (deterministic fallback)", async () => {
    const actors = await createActors({ riders: 1, restaurants: 1, customers: 1 });
    const customer = actors.customers[0];
    const restaurant = actors.restaurants[0];
    const order = await createOrder(customer.token, restaurant.id, [{ name: "A", price: 100, qty: 1 }], { lat: 13, lng: 77.7 }, "support_1");
    const orderId = order.body.id;

    // move to ACCEPTED but PENDING payment -> still PLACED/PENDING; ask and compare to DB
    const resp = await request(app)
      .post("/api/support/ask")
      .set("Authorization", `Bearer ${customer.token}`)
      .send({ question: "Where is my order?", order_id: orderId });

    expect(resp.status).toBe(200);
    expect(resp.body.order_status).toBe("PLACED");
    expect(typeof resp.body.answer).toBe("string");
    expect(resp.body.answer.length).toBeGreaterThan(0);
    expect(Array.isArray(resp.body.grounded_in)).toBe(true);
    // grounded_in should include get_order
    expect(resp.body.grounded_in.some((g: any) => g.tool === "get_order")).toBe(true);
  });

  it("returns 403 for a different customer asking about someone else's order", async () => {
    const actors = await createActors({ riders: 1, restaurants: 1, customers: 2 });
    const c1 = actors.customers[0];
    const c2 = actors.customers[1];
    const restaurant = actors.restaurants[0];
    const order = await createOrder(c1.token, restaurant.id, [{ name: "A", price: 100, qty: 1 }], { lat: 13, lng: 77.7 }, "support_2");
    const resp = await request(app)
      .post("/api/support/ask")
      .set("Authorization", `Bearer ${c2.token}`)
      .send({ question: "Where is my order?", order_id: order.body.id });
    expect(resp.status).toBe(403);
  });

  it("delay endpoint returns a valid reason for admin", async () => {
    const actors = await createActors({ riders: 1, restaurants: 1, customers: 1 });
    const customer = actors.customers[0];
    const restaurant = actors.restaurants[0];
    const order = await createOrder(customer.token, restaurant.id, [{ name: "A", price: 100, qty: 1 }], { lat: 13, lng: 77.7 }, "delay_1");
    const admin = await request(app).post("/api/auth/login").send({ email: "admin@tomato.test", password: "admin-secret" });
    const token = admin.body.token;
    const resp = await request(app)
      .get(`/api/admin/orders/${order.body.id}/delay`)
      .set("Authorization", `Bearer ${token}`);
    expect(resp.status).toBe(200);
    expect(["RESTAURANT_PREP_DELAY","NO_RIDER_AVAILABLE","RIDER_SLOW_OR_ROUTE","PAYMENT_DELAY","CUSTOMER_UNREACHABLE","NOT_DELAYED","UNKNOWN"]).toContain(resp.body.delay_reason);
  });
});
