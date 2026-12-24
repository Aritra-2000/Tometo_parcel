import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import request from "supertest";
import { createHmac } from "crypto";
import app from "../src/server";
import { query, closeDb } from "../src/db";
import { clearQueues } from "../src/queue";
import { stopWorker } from "../src/worker";

export const WEBHOOK_SECRET = "whsec_aiopen_r2_test";
export const SECRET = process.env.PAYMENT_WEBHOOK_SECRET || WEBHOOK_SECRET;

export async function ensureSchema() {
  await query(`CREATE SCHEMA IF NOT EXISTS public`);
  await query(
    `CREATE TABLE IF NOT EXISTS _migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())`,
  );
  const migrationsDir = join(process.cwd(), "migrations");
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();

  // Bootstrap: if the base tables exist but no ledger, mark 001 as applied.
  const baseCheck = await query(`SELECT to_regclass('public.users') AS t`);
  if (baseCheck.rows[0].t) {
    await query(
      `INSERT INTO _migrations (name) VALUES ('001_schema.sql') ON CONFLICT DO NOTHING`,
    );
  }

  for (const file of files) {
    const done = await query(`SELECT 1 FROM _migrations WHERE name = $1`, [file]);
    if (done.rows.length > 0) continue;
    const sql = readFileSync(join(migrationsDir, file), "utf8");
    await query(sql);
    await query(`INSERT INTO _migrations (name) VALUES ($1)`, [file]);
  }
}

export function signWebhook(rawBody: string, secret: string = SECRET, t?: number) {
  const ts = t ?? Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", secret).update(`${ts}.${rawBody}`).digest("hex");
  return { "X-Signature": `t=${ts},v1=${v1}`, "Content-Type": "application/json" };
}

export async function resetDb() {
  clearQueues();
  await query(`TRUNCATE order_tried_riders, rider_locations, order_events, idempotency_keys, payment_events, offers, orders, riders, restaurants, customers, users RESTART IDENTITY CASCADE`);
}

export async function createActors(opts: {
  riders: number;
  restaurants: number;
  customers: number;
  near?: { lat: number; lng: number };
  rider_capacity?: number;
}) {
  const resp = await request(app)
    .post("/api/eval/actors")
    .send({
      riders: opts.riders,
      restaurants: opts.restaurants,
      customers: opts.customers,
      near: opts.near ?? { lat: 12.97, lng: 77.59 },
      rider_capacity: opts.rider_capacity ?? 2,
    });
  if (resp.status !== 200) throw new Error(`createActors failed: ${resp.status} ${JSON.stringify(resp.body)}`);
  return resp.body;
}

export async function pingRider(riderId: string, token: string, lat: number, lng: number) {
  await request(app).post(`/api/riders/${riderId}/location`).set("Authorization", `Bearer ${token}`).send({ lat, lng }).expect(204);
}

export async function signAndPay(orderId: string, amount: number) {
  const body = JSON.stringify({ id: `evt_${Date.now()}_${Math.random()}`, type: "payment.succeeded", data: { order_id: orderId, amount } });
  const headers = signWebhook(body);
  return request(app).post("/api/payments/webhook").set(headers).send(body);
}

export async function createOrder(customerToken: string, restaurantId: string, items: any[], delivery: { lat: number; lng: number }, idemKey: string) {
  return request(app)
    .post("/api/orders")
    .set("Authorization", `Bearer ${customerToken}`)
    .set("Idempotency-Key", idemKey)
    .send({ restaurant_id: restaurantId, items, delivery });
}

export async function transition(orderToken: string, orderId: string, status: string) {
  return request(app)
    .post(`/api/orders/${orderId}/status`)
    .set("Authorization", `Bearer ${orderToken}`)
    .send({ status });
}

export async function waitFor(fn: () => Promise<boolean>, timeoutMs = 5000, intervalMs = 100): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

export async function pollOffers(riderToken: string, riderId: string) {
  const resp = await request(app).get(`/api/riders/${riderId}/offers`).set("Authorization", `Bearer ${riderToken}`);
  return resp.body?.offers ?? [];
}

export async function acceptOffer(riderToken: string, riderId: string, offerId: string) {
  return request(app)
    .post(`/api/riders/${riderId}/offers/${offerId}/accept`)
    .set("Authorization", `Bearer ${riderToken}`);
}

export async function pollOffersFor(token: string, riderId: string) {
  const resp = await request(app).get(`/api/riders/${riderId}/offers`).set("Authorization", `Bearer ${token}`);
  return resp.body?.offers ?? [];
}

export async function acceptOfferFor(token: string, riderId: string, offerId: string) {
  return request(app).post(`/api/riders/${riderId}/offers/${offerId}/accept`).set("Authorization", `Bearer ${token}`);
}

export async function closeAll() {
  await stopWorker();
  await closeDb();
}
