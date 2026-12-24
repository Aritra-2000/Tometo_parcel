import { Router } from "express";
import * as supportService from "./service";
import { askSchema } from "./schemas";
import { validateBody } from "../../common/validation";
import { authenticate } from "../../common/auth";
import { AppError, ErrorCodes } from "../../common/errors";

const router = Router();

router.post(
  "/ask",
  authenticate,
  validateBody(askSchema),
  async (req, res, next) => {
    try {
      const user = (req as any).user;
      if (user?.role !== "customer" && user?.role !== "admin") {
        throw new AppError(403, ErrorCodes.FORBIDDEN, "Only customers or admins can ask support");
      }
      // Enforce ownership in the tool/route layer (not the prompt) for explicit order_id.
      if (req.body.order_id && !(await supportService.assertOrderAccess(req.body.order_id, user))) {
        throw new AppError(403, ErrorCodes.FORBIDDEN, "Not your order");
      }
      const result = await supportService.askSupport(user, req.body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

export default router;
