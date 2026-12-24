import { z } from "zod";

export const askSchema = z.object({
  question: z.string().min(1),
  order_id: z.string().uuid().optional(),
});

export type AskInput = z.infer<typeof askSchema>;

export const DELAY_REASONS = [
  "RESTAURANT_PREP_DELAY",
  "NO_RIDER_AVAILABLE",
  "RIDER_SLOW_OR_ROUTE",
  "PAYMENT_DELAY",
  "CUSTOMER_UNREACHABLE",
  "NOT_DELAYED",
  "UNKNOWN",
] as const;
