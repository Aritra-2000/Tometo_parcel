import { Router } from "express";
import * as dispatchService from "./service";
import { authenticate } from "../../common/auth";
import { riderIdParamSchema, offerIdParamSchema } from "./schemas";

const router = Router();

router.get(
  "/:id/offers",
  authenticate,
  async (req, res, next) => {
    try {
      const params = riderIdParamSchema.parse(req.params);
      const offers = await dispatchService.getRiderOffers(
        params.id,
        (req as any).user.sub,
        (req as any).user.role,
      );
      res.json({ offers });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/:id/offers/:offerId/accept",
  authenticate,
  async (req, res, next) => {
    try {
      const params = { ...riderIdParamSchema.parse(req.params), ...offerIdParamSchema.parse(req.params) };
      const result = await dispatchService.handleAcceptOffer(
        params.offerId,
        params.id,
        (req as any).user.sub,
        (req as any).user.role,
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

export default router;
