import { z } from "zod";

export const acceptOfferSchema = z.object({});

export type AcceptOfferInput = z.infer<typeof acceptOfferSchema>;

export const riderIdParamSchema = z.object({
  id: z.string().uuid(),
});

export const offerIdParamSchema = z.object({
  offerId: z.string().uuid(),
});
