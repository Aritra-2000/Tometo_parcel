import { z } from "zod";

const itemSchema = z.object({
  name: z.string().min(1),
  price: z.number().positive(),
  qty: z.number().int().positive(),
});

export const createOrderSchema = z.object({
  restaurant_id: z.string().uuid(),
  items: z.array(itemSchema).min(1),
  delivery: z.object({
    lat: z.number(),
    lng: z.number(),
    address: z.string().optional(),
  }),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const transitionStatusSchema = z.object({
  status: z.enum([
    "PLACED",
    "ACCEPTED",
    "READY",
    "PICKED_UP",
    "DELIVERED",
    "CANCELLED",
  ]),
});

export type TransitionStatusInput = z.infer<typeof transitionStatusSchema>;

export const orderIdParamSchema = z.object({
  id: z.string().uuid(),
});
