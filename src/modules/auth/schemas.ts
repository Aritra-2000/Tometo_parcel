import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export type LoginInput = z.infer<typeof loginSchema>;

// Signup: self-service registration for customer / restaurant / rider.
// `admin` is deliberately NOT in the enum — admins are only seeded on boot,
// so clients can never mint themselves an admin account.
export const signupSchema = z
  .object({
    email: z.string().email(),
    password: z.string().min(8, "Password must be at least 8 characters"),
    role: z.enum(["customer", "restaurant", "rider"]).default("customer"),
    name: z.string().min(1, "Name is required"),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    capacity: z.number().int().min(1).max(10).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.role === "restaurant" && (value.lat === undefined || value.lng === undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["lat"],
        message: "Restaurant signup requires lat and lng",
      });
    }
  });

export type SignupInput = z.infer<typeof signupSchema>;
