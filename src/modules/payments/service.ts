import { createHmac, timingSafeEqual } from "crypto";
import { config } from "../../config";
import * as paymentsRepo from "./repo";
import type { WebhookBody } from "./schemas";
import { AppError, ErrorCodes } from "../../common/errors";
import { publishTracking } from "../../common/tracking";
import { webhookBodySchema } from "./schemas";

export function parseSignature(header: string | undefined) {
  if (!header) return null;
  const parts = header.split(",");
  let t: string | undefined;
  let v1: string | undefined;
  for (const part of parts) {
    const [k, ...rest] = part.split("=");
    const v = rest.join("=");
    if (k === "t") t = v;
    if (k === "v1") v1 = v;
  }
  if (!t || !v1) return null;
  return { t, v1 };
}

export function verifySignature(rawBody: Buffer, signature: string | undefined) {
  const parsed = parseSignature(signature);
  if (!parsed) {
    throw new AppError(401, ErrorCodes.INVALID_SIGNATURE, "Missing or malformed signature");
  }

  const now = Math.floor(Date.now() / 1000);
  const t = Number(parsed.t);
  if (!Number.isFinite(t) || Math.abs(now - t) > config.webhookToleranceSeconds) {
    throw new AppError(400, ErrorCodes.STALE_WEBHOOK, "Timestamp outside tolerance");
  }

  const payload = `${parsed.t}.${rawBody.toString("latin1")}`;
  const expected = createHmac("sha256", config.paymentWebhookSecret).update(payload).digest("hex");

  const expectedBuf = Buffer.from(expected, "hex");
  const actualBuf = Buffer.from(parsed.v1, "hex");
  if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
    throw new AppError(401, ErrorCodes.INVALID_SIGNATURE, "Signature mismatch");
  }

  return parsed;
}

export async function handleWebhook(rawBody: Buffer, signature: string | undefined) {
  verifySignature(rawBody, signature);

  let body: WebhookBody;
  try {
    body = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw new AppError(400, ErrorCodes.VALIDATION_ERROR, "Invalid JSON body");
  }

  const result = webhookBodySchema.safeParse(body);
  if (!result.success) {
    throw new AppError(400, ErrorCodes.VALIDATION_ERROR, "Invalid webhook body");
  }
  body = result.data;

  // Unknown type → 200 ignored
  if (body.type !== "payment.succeeded") {
    return { ignored: true, type: body.type };
  }

  const order = await paymentsRepo.getOrderForPayment(body.data.order_id);
  if (!order) {
    throw new AppError(400, ErrorCodes.VALIDATION_ERROR, "Order not found");
  }

  if (Number(body.data.amount) !== Number(order.total)) {
    throw new AppError(400, ErrorCodes.VALIDATION_ERROR, "Amount does not match order total");
  }

  const inserted = await paymentsRepo.recordPaymentEvent(body.id, body.data.order_id, body.data.amount);
  if (!inserted) {
    return { duplicate: true };
  }

  const updated = await paymentsRepo.markOrderPaid(body.data.order_id);
  if (!updated) {
    return { duplicate: true };
  }

  publishTracking(body.data.order_id, {
    type: "payment_paid",
    order_id: body.data.order_id,
    payment_status: "PAID",
  });

  return { paid: true, order_id: body.data.order_id };
}
