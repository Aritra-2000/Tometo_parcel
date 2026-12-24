import { z } from "zod";

export const locationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  ts: z.number().optional(),
});

export type LocationInput = z.infer<typeof locationSchema>;

export const riderIdParamSchema = z.object({
  id: z.string().uuid(),
});
