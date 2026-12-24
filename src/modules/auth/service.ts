import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { config } from "../../config";
import * as authRepo from "./repo";
import type { LoginInput } from "./schemas";
import { AppError, ErrorCodes } from "../../common/errors";

const JWT_EXPIRES_IN = "7d";

export async function login(input: LoginInput) {
  const user = await authRepo.findUserByEmail(input.email);
  if (!user) {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, "Invalid credentials");
  }

  const valid = await bcrypt.compare(input.password, user.password_hash);
  if (!valid) {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, "Invalid credentials");
  }

  const token = jwt.sign({ sub: user.id, role: user.role }, config.jwtSecret, {
    expiresIn: JWT_EXPIRES_IN,
  });

  return { token, role: user.role, id: user.id };
}

export async function seedAdmin() {
  return authRepo.ensureAdmin();
}

export async function getProfile(userId: string) {
  return authRepo.findUserById(userId);
}
