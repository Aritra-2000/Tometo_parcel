import { z } from "zod";

export const webhookBodySchema = z.object({
  id: z.string(),
  type: z.string(),
  data: z.object({
    order_id: z.string().uuid(),
    amount: z.number().positive(),
  }),
});

export type WebhookBody = z.infer<typeof webhookBodySchema>;
