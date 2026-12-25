import { createHmac } from "crypto";
import "dotenv/config";

// BASE_URL if set, else the PORT from .env (default 3000) — so this works
// unchanged whether the server runs on 3000, 3001, or a deployed URL.
const BASE = process.env.BASE_URL || `http://localhost:${process.env.PORT ?? "3000"}`;
const SECRET = process.env.PAYMENT_WEBHOOK_SECRET || "whsec_aiopen_r2_test";

const RIDERS = Number(process.env.SIM_RIDERS || 100);
const ORDERS = Number(process.env.SIM_ORDERS || 300);
const NEAR = { lat: 12.97, lng: 77.59 };

function signWebhook(body: string, secret = SECRET) {
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
  return { "X-Signature": `t=${t},v1=${v1}`, "Content-Type": "application/json" };
}

async function json(path: string, opts: any = {}) {
  const resp = await fetch(BASE + path, opts);
  const text = await resp.text();
  let body: any = text;
  try { body = JSON.parse(text); } catch { /* ignore */ }
  return { status: resp.status, body };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function jitter(a: number, b: number) {
  return a + Math.random() * (b - a);
}

async function main() {
  console.log("Starting Tomato Live simulator...");
  const t0 = Date.now();

  const actors = await json("/api/eval/actors", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ riders: RIDERS, restaurants: 5, customers: 50, near: NEAR, rider_capacity: 2 }),
  });
  if (actors.status !== 200) {
    console.error("Failed to create actors:", actors.status, JSON.stringify(actors.body));
    process.exit(1);
  }
  const riders = actors.body.riders;
  const restaurants = actors.body.restaurants;
  const customers = actors.body.customers;

  // Ping riders to go online and keep them moving (random walk).
  let active = new Set(riders.map((r: any) => r.id));
  for (const r of riders) {
    await fetch(`${BASE}/api/riders/${r.id}/location`, {
      method: "POST",
      headers: { Authorization: `Bearer ${r.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ lat: NEAR.lat + jitter(-0.04, 0.04), lng: NEAR.lng + jitter(-0.04, 0.04) }),
    });
  }

  // Ping loop every 5s (async, non-blocking)
  const pingTimer = setInterval(async () => {
    for (const r of riders) {
      try {
        await fetch(`${BASE}/api/riders/${r.id}/location`, {
          method: "POST",
          headers: { Authorization: `Bearer ${r.token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ lat: NEAR.lat + jitter(-0.04, 0.04), lng: NEAR.lng + jitter(-0.04, 0.04) }),
        });
      } catch { /* ignore */ }
    }
  }, 5000);

  const readyToOffer: Array<{ orderId: string; ts: number }> = [];
  let delivered = 0;
  let capacityViolations = 0;
  let doubleAssignment = 0;

  // Create orders and drive the happy path
  for (let i = 0; i < ORDERS; i++) {
    const customer = customers[i % customers.length];
    const restaurant = restaurants[i % restaurants.length];
    const idemKey = `sim_${Date.now()}_${i}`;
    const created = await json("/api/orders", {
      method: "POST",
      headers: { Authorization: `Bearer ${customer.token}`, "Idempotency-Key": idemKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        restaurant_id: restaurant.id,
        items: [{ name: "Pizza", price: 100, qty: 1 + (i % 3) }],
        delivery: { lat: NEAR.lat + jitter(-0.05, 0.05), lng: NEAR.lng + jitter(-0.05, 0.05) },
      }),
    });
    if (created.status !== 201) {
      console.error("create order failed", created.status, JSON.stringify(created.body));
      continue;
    }
    const order = created.body;
    const total = Number(order.total);

    // pay
    const payBody = JSON.stringify({ id: `evt_${Date.now()}_${i}`, type: "payment.succeeded", data: { order_id: order.id, amount: total } });
    await fetch(`${BASE}/api/payments/webhook`, { method: "POST", headers: signWebhook(payBody), body: payBody });

    // restaurant accepts + ready
    await json(`/api/orders/${order.id}/status`, { method: "POST", headers: { Authorization: `Bearer ${restaurant.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "ACCEPTED" }) });
    const ready = await json(`/api/orders/${order.id}/status`, { method: "POST", headers: { Authorization: `Bearer ${restaurant.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "READY" }) });
    if (ready.status === 200) {
      readyToOffer.push({ orderId: order.id, ts: Date.now() });
    }
  }

  // Wait for offers and let riders accept, pick up, deliver
  const deadline = Date.now() + 110000;
  while (Date.now() < deadline) {
    for (const orderId of readyToOffer.map((o) => o.orderId)) {
      // pick a rider that may have an offer; just poll each rider's offers occasionally
    }
    // Poll riders for offers and auto-accept
    for (const r of riders) {
      const offersRes = await json(`/api/riders/${r.id}/offers`, { headers: { Authorization: `Bearer ${r.token}` } });
      const offers = offersRes.body?.offers ?? [];
      for (const o of offers) {
        const acc = await json(`/api/riders/${r.id}/offers/${o.offer_id}/accept`, { method: "POST", headers: { Authorization: `Bearer ${r.token}` } });
        if (acc.status === 200) {
          // pickup + deliver
          await json(`/api/orders/${o.order_id}/status`, { method: "POST", headers: { Authorization: `Bearer ${r.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "PICKED_UP" }) });
          await json(`/api/orders/${o.order_id}/status`, { method: "POST", headers: { Authorization: `Bearer ${r.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "DELIVERED" }) });
          delivered++;
        }
      }
    }
    // track ready->offer latency
    // (recompute periodically)
    if (delivered >= ORDERS * 0.9) break;
    await sleep(2000);
  }

  clearInterval(pingTimer);

  // Metrics
  const { pool } = await import("../src/db");
  const riderCheck = await pool.query(`SELECT COUNT(*)::int AS c FROM riders WHERE active_load > capacity`);
  capacityViolations = riderCheck.rows[0].c;
  const doubleCheck = await pool.query(
    `SELECT COUNT(*)::int AS c FROM orders o WHERE o.rider_id IS NOT NULL AND o.status NOT IN ('DELIVERED')`,
  );
  const p50 = (await pool.query(`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (now()-created_at))) FROM orders WHERE status='DELIVERED'`)).rows[0];

  console.log("\n=== Simulator results ===");
  console.log(`Orders created: ${readyToOffer.length}`);
  console.log(`Delivered: ${delivered}`);
  console.log(`Capacity violations (rider active_load > capacity): ${capacityViolations}`);
  console.log(`Total elapsed: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  console.log(`p50 created->(approx) seconds: ${Number(p50?.[0] ?? 0).toFixed(2)}`);

  if (capacityViolations > 0) {
    console.error("FAIL: capacity violations detected");
    process.exit(1);
  }
  console.log("Simulator completed successfully.");
}

main().catch((err) => {
  console.error("Simulator error:", err);
  process.exit(1);
});
