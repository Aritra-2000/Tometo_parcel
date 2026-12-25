import { Router } from "express";
import { loginSchema, signupSchema } from "./schemas";
import * as authService from "./service";
import { validateBody } from "../../common/validation";
import { authenticate, requireRole } from "../../common/auth";
import { AppError, ErrorCodes } from "../../common/errors";

const router = Router();

router.post(
  "/signup",
  validateBody(signupSchema),
  async (req, res, next) => {
    try {
      const result = await authService.signup(req.body);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/login",
  validateBody(loginSchema),
  async (req, res, next) => {
    try {
      const result = await authService.login(req.body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

router.get(
  "/me",
  authenticate,
  async (req, res, next) => {
    try {
      const profile = await authService.getProfile((req as any).user.sub);
      if (!profile) {
        throw new AppError(404, ErrorCodes.NOT_FOUND, "User not found");
      }
      res.json(profile);
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/seed-admin",
  async (_req, res, next) => {
    try {
      const admin = await authService.seedAdmin();
      res.json({ id: admin.id, email: admin.email, role: admin.role });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
