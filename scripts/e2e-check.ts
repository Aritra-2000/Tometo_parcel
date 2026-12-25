import { createHmac } from "crypto";
import "dotenv/config";

// BASE_URL if set, else the PORT from .env (default 3000).
const BASE = process.env.BASE_URL || `http://localhost:${process.env.PORT ?? "3000"}`;
const SECRET = "whsec_aiopen_r2_test";

function signWebhook(body: string) {
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", SECRET).update(`${t}.${body}`).digest("hex");
  return { "X-Signature": `t=${t},v1=${v1}`, "Content-Type": "application/json" };
}
async function json(path: string, opts: any = {}) {
  const r = await fetch(BASE + path, opts);
  const text = await r.text();
  let body: any = text; try { body = JSON.parse(text); } catch {}
  return { status: r.status, body };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const actors = await json("/api/eval/actors", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ riders: 5, restaurants: 2, customers: 3, near: { lat: 12.97, lng: 77.59 }, rider_capacity: 2 }),
  });
  if (actors.status !== 200) { console.error("actors fail", actors.status, actors.body); process.exit(1); }
  const rider = actors.body.riders[0];
  const rest = actors.body.restaurants[0];
  const cust = actors.body.customers[0];

  await fetch(`${BASE}/api/riders/${rider.id}/location`, {
    method: "POST", headers: { Authorization: `Bearer ${rider.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ lat: 12.97, lng: 77.59 }),
  });

  const created = await json("/api/orders", {
    method: "POST", headers: { Authorization: `Bearer ${cust.token}`, "Idempotency-Key": `e2e_${Date.now()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ restaurant_id: rest.id, items: [{ name: "Pizza", price: 250, qty: 1 }], delivery: { lat: 12.971, lng: 77.591 } }),
  });
  if (created.status !== 201) { console.error("create fail", created.status, created.body); process.exit(1); }
  const order = created.body;
  const total = Number(order.total);

  const payBody = JSON.stringify({ id: `evt_${Date.now()}`, type: "payment.succeeded", data: { order_id: order.id, amount: total } });
  const pay = await fetch(`${BASE}/api/payments/webhook`, { method: "POST", headers: signWebhook(payBody), body: payBody });
  if (pay.status !== 200) { console.error("webhook fail", pay.status, await pay.text()); process.exit(1); }

  const acc = await json(`/api/orders/${order.id}/status`, { method: "POST", headers: { Authorization: `Bearer ${rest.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "ACCEPTED" }) });
  if (acc.status !== 200) { console.error("accept fail", acc.status, acc.body); process.exit(1); }

  const tReady = Date.now();
  const ready = await json(`/api/orders/${order.id}/status`, { method: "POST", headers: { Authorization: `Bearer ${rest.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "READY" }) });
  if (ready.status !== 200) { console.error("ready fail", ready.status, ready.body); process.exit(1); }

  // Poll for an offer across ALL riders up to 5s: dispatch offers the order
  // to the nearest free rider, which is not necessarily riders[0].
  let offerId: string | null = null;
  let offeredRider: any = null;
  for (let i = 0; i < 50 && !offerId; i++) {
    for (const r of actors.body.riders) {
      const o = await json(`/api/riders/${r.id}/offers`, { headers: { Authorization: `Bearer ${r.token}` } });
      if (o.body?.offers?.length) { offerId = o.body.offers[0].offer_id; offeredRider = r; break; }
    }
    if (!offerId) await sleep(100);
  }
  if (!offerId || !offeredRider) { console.error("NO OFFER within 5s"); process.exit(1); }
  const offerLatency = (Date.now() - tReady) / 1000;

  const accept = await json(`/api/riders/${offeredRider.id}/offers/${offerId}/accept`, { method: "POST", headers: { Authorization: `Bearer ${offeredRider.token}` } });
  if (accept.status !== 200) { console.error("accept fail", accept.status, accept.body); process.exit(1); }

  const pick = await json(`/api/orders/${order.id}/status`, { method: "POST", headers: { Authorization: `Bearer ${offeredRider.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "PICKED_UP" }) });
  if (pick.status !== 200) { console.error("pickup fail", pick.status, pick.body); process.exit(1); }
  const deliv = await json(`/api/orders/${order.id}/status`, { method: "POST", headers: { Authorization: `Bearer ${offeredRider.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "DELIVERED" }) });
  if (deliv.status !== 200) { console.error("deliver fail", deliv.status, deliv.body); process.exit(1); }

  console.log(`E2E OK: READY->offer ${offerLatency.toFixed(2)}s, total flow completed. rider_capacity=${rider.capacity}`);
}
main().catch((e) => { console.error("ERR", e); process.exit(1); });