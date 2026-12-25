import { createHmac } from "crypto";
import "dotenv/config";

// BASE_URL if set, else the PORT from .env (default 3000).
const BASE = process.env.BASE_URL || `http://localhost:${process.env.PORT ?? "3000"}`;
const SECRET = process.env.PAYMENT_WEBHOOK_SECRET || "whsec_aiopen_r2_test";

async function main() {
  const orderId = process.argv[2];
  const amount = process.argv[3];
  if (!orderId || !amount) {
    console.error("Usage: npx tsx scripts/mock-payment.ts <order_id> <amount>");
    process.exit(1);
  }

  const body = JSON.stringify({
    id: `evt_mock_${Date.now()}`,
    type: "payment.succeeded",
    data: { order_id: orderId, amount: Number(amount) },
  });
  const t = Math.floor(Date.now() / 1000);
  const payload = `${t}.${body}`;
  const v1 = createHmac("sha256", SECRET).update(payload).digest("hex");

  const resp = await fetch(`${BASE}/api/payments/webhook`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Signature": `t=${t},v1=${v1}`,
    },
    body,
  });
  console.log(resp.status, await resp.text());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
