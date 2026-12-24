import { Router } from "express";
import * as paymentsService from "./service";
import { authenticate, requireRoleMiddleware } from "../../common/auth";
import { AppError, ErrorCodes } from "../../common/errors";
import { config } from "../../config";

const router = Router();

router.post(
  "/webhook",
  async (req, res, next) => {
    try {
      // Express json middleware already parsed body; we need raw. 
      // This route must be registered with express.raw before json. See server.ts.
      const rawBody: Buffer = (req as any).rawBody;
      const result = await paymentsService.handleWebhook(rawBody, req.headers["x-signature"] as string | undefined);
      if (result.ignored) return res.status(200).json({ ignored: true });
      if (result.duplicate) return res.status(200).json({ duplicate: true });
      res.status(200).json({ paid: true, order_id: result.order_id });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/mock/charge",
  authenticate,
  requireRoleMiddleware("admin"),
  async (req, res, next) => {
    try {
      const { order_id, amount } = req.body as { order_id: string; amount: number };
      if (!order_id || !amount) {
        throw new AppError(400, ErrorCodes.VALIDATION_ERROR, "order_id and amount required");
      }
      // Trigger a signed call to the webhook by constructing the HMAC over a raw body
      const crypto = await import("crypto");
      const body = JSON.stringify({ id: `evt_mock_${Date.now()}`, type: "payment.succeeded", data: { order_id, amount } });
      const t = Math.floor(Date.now() / 1000);
      const payload = `${t}.${body}`;
      const v1 = crypto.createHmac("sha256", config.paymentWebhookSecret).update(payload).digest("hex");

      const base = `http://localhost:${process.env.PORT ?? 3000}`;
      const resp = await fetch(`${base}/api/payments/webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Signature": `t=${t},v1=${v1}`,
        },
        body,
      });
      const json = await resp.json();
      res.status(resp.status).json(json);
    } catch (err) {
      next(err);
    }
  },
);

export default router;
