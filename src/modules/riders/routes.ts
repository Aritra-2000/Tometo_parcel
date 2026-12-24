import { Router } from "express";
import * as ridersService from "./service";
import { locationSchema, riderIdParamSchema } from "./schemas";
import { validateBody } from "../../common/validation";
import { authenticate } from "../../common/auth";

const router = Router();

router.post(
  "/:id/location",
  authenticate,
  validateBody(locationSchema),
  async (req, res, next) => {
    try {
      const params = riderIdParamSchema.parse(req.params);
      await ridersService.ingestLocation(
        params.id,
        (req as any).user.sub,
        (req as any).user.role,
        req.body,
      );
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  },
);

router.get(
  "/:id/location",
  authenticate,
  async (req, res, next) => {
    try {
      const params = riderIdParamSchema.parse(req.params);
      const loc = await ridersService.getRiderLocation(params.id);
      res.json(loc ?? { lat: null, lng: null, ts: null });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
