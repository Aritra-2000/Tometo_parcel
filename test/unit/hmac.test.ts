import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createHmac } from "crypto";

describe("webhook signature verification", () => {
  const SECRET = "whsec_aiopen_r2_test";

  const sign = (raw: string, t: number) => {
    const payload = `${t}.${raw}`;
    const v1 = createHmac("sha256", SECRET).update(payload).digest("hex");
    return `t=${t},v1=${v1}`;
  };

  it("accepts a valid fresh signature", async () => {
    const { verifySignature } = await import("../../src/modules/payments/service");
    const raw = Buffer.from(JSON.stringify({ id: "evt_1", type: "payment.succeeded", data: { order_id: "00000000-0000-0000-0000-000000000001", amount: 100 } }));
    const t = Math.floor(Date.now() / 1000);
    expect(() => verifySignature(raw, sign(raw.toString("utf8"), t))).not.toThrow();
  });

  it("rejects a forged signature", async () => {
    const { verifySignature } = await import("../../src/modules/payments/service");
    const raw = Buffer.from("{}");
    const t = Math.floor(Date.now() / 1000);
    expect(() => verifySignature(raw, sign(raw.toString("utf8"), t).replace("v1=", "v1=deadbeef"))).toThrow();
  });

  it("rejects a stale timestamp", async () => {
    const { verifySignature } = await import("../../src/modules/payments/service");
    const raw = Buffer.from("{}");
    const oldT = Math.floor(Date.now() / 1000) - 3600;
    expect(() => verifySignature(raw, sign(raw.toString("utf8"), oldT))).toThrow();
  });

  it("rejects a missing signature header", async () => {
    const { verifySignature } = await import("../../src/modules/payments/service");
    const raw = Buffer.from("{}");
    expect(() => verifySignature(raw, undefined)).toThrow();
  });
});
