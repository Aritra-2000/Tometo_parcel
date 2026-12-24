import { Router, Request, Response, NextFunction } from "express";
import * as ordersService from "./service";
import { createOrderSchema, transitionStatusSchema, orderIdParamSchema } from "./schemas";
import { validateBody } from "../../common/validation";
import { authenticate } from "../../common/auth";
import { AppError, ErrorCodes } from "../../common/errors";

const router = Router();

interface AuthRequest extends Request {
  user?: { sub: string; role: string };
}

function idempotencyKey(req: AuthRequest): string {
  const key = req.headers["idempotency-key"];
  if (!key || typeof key !== "string") {
    throw new AppError(400, ErrorCodes.VALIDATION_ERROR, "Missing Idempotency-Key header");
  }
  return key;
}

router.get(
  "/",
  authenticate,
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const orders = await ordersService.listOrdersService(req.user!.sub, req.user!.role);
      res.json({ orders });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/",
  authenticate,
  validateBody(createOrderSchema),
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const key = idempotencyKey(req);
      const result = await ordersService.createOrder(req.user!.sub, req.user!.role, req.body, key);
      res.status(result.replay ? 200 : 201).json(result.order);
    } catch (err) {
      next(err);
    }
  },
);

router.get(
  "/:id",
  authenticate,
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const params = orderIdParamSchema.parse(req.params);
      const order = await ordersService.getOrderService(params.id, req.user!.sub, req.user!.role);
      res.json(order);
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/:id/status",
  authenticate,
  validateBody(transitionStatusSchema),
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const params = orderIdParamSchema.parse(req.params);
      const order = await ordersService.transitionOrder(params.id, req.user!.sub, req.user!.role, req.body);
      res.json(order);
    } catch (err) {
      next(err);
    }
  },
);

export default router;
