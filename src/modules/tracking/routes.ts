import { Router, Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { config } from "../../config";
import * as trackingService from "./service";
import { addSSEClient, removeSSEClient } from "../../common/sse";
import { orderIdParamSchema } from "./schemas";
import { AppError, ErrorCodes } from "../../common/errors";

const router = Router();

interface AuthRequest extends Request {
  user?: { sub: string; role: string };
}

function resolveToken(req: AuthRequest): string | undefined {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) return header.slice(7);
  if (req.query.token) return String(req.query.token);
  return undefined;
}

router.get(
  "/:id/track",
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const params = orderIdParamSchema.parse(req.params);
      const token = resolveToken(req);
      if (!token) {
        throw new AppError(401, ErrorCodes.UNAUTHENTICATED, "Missing bearer token");
      }

      let payload: any;
      try {
        payload = jwt.verify(token, config.jwtSecret);
      } catch {
        throw new AppError(401, ErrorCodes.UNAUTHENTICATED, "Invalid or expired token");
      }

      const order = await trackingService.getOrderForTracking(params.id);
      if (!order) {
        throw new AppError(404, ErrorCodes.NOT_FOUND, "Order not found");
      }

      if (payload.role !== "admin" && order.customer_id !== payload.sub) {
        throw new AppError(403, ErrorCodes.FORBIDDEN, "Not authorized to track this order");
      }

      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
      });

      const client = { res };
      addSSEClient(params.id, client);

      // Send snapshot immediately
      const snapshot = await trackingService.getSnapshotData(params.id);
      res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot ?? { order_id: params.id })}\n\n`);

      // Heartbeat every 15s
      const hb = setInterval(() => {
        try {
          res.write(": ping\n\n");
        } catch {
          clearInterval(hb);
        }
      }, 15000);

      req.on("close", () => {
        clearInterval(hb);
        removeSSEClient(params.id, client);
        try {
          res.end();
        } catch {
          // ignore
        }
      });

      req.on("error", () => {
        clearInterval(hb);
        removeSSEClient(params.id, client);
      });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
