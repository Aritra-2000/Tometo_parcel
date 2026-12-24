import { Router } from "express";
import { authenticate, requireRoleMiddleware } from "../../common/auth";
import { classifyDelay } from "./service";
import { AppError, ErrorCodes } from "../../common/errors";

const router = Router();

router.get(
  "/orders/:id/delay",
  authenticate,
  requireRoleMiddleware("admin"),
  async (req, res, next) => {
    try {
      const { id } = req.params as { id: string };
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
        throw new AppError(404, ErrorCodes.NOT_FOUND, "Order not found");
      }
      const reason = await classifyDelay(id);
      res.json({ order_id: id, delay_reason: reason });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
