import { RequestHandler, Request, NextFunction, Response } from "express";
import { config } from "../config";
import jwt from "jsonwebtoken";
import { AppError, ErrorCodes } from "./errors";

export interface AuthUser {
  sub: string;
  role: string;
}

interface AuthRequest extends Request {
  user?: AuthUser;
}

export function authenticate(req: AuthRequest, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  let token: string | undefined;

  if (header?.startsWith("Bearer ")) {
    token = header.slice(7);
  } else if (req.query.token) {
    token = String(req.query.token);
  }

  if (!token) {
    next(new AppError(401, ErrorCodes.UNAUTHENTICATED, "Missing bearer token"));
    return;
  }

  try {
    const payload = jwt.verify(token, config.jwtSecret) as AuthUser;
    req.user = { sub: payload.sub, role: payload.role };
    next();
  } catch {
    next(new AppError(401, ErrorCodes.UNAUTHENTICATED, "Invalid or expired token"));
  }
}

export const authenticateMiddleware: RequestHandler = (req, res, next) => {
  authenticate(req as AuthRequest, res, (err?: unknown) => {
    if (err) next(err);
    else next();
  });
};

export function requireRole(...allowedRoles: string[]) {
  return (req: AuthRequest, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, ErrorCodes.UNAUTHENTICATED, "Authentication required"));
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      next(new AppError(403, ErrorCodes.FORBIDDEN, "Insufficient role"));
      return;
    }
    next();
  };
}

export const requireRoleMiddleware =
  (...roles: string[]): RequestHandler =>
  (req, res, next) => {
    requireRole(...roles)(req as AuthRequest, res, (err?: unknown) => {
      if (err) next(err);
      else next();
    });
  };

export function ownershipOrRole(resourceUserId: string, user: AuthUser): boolean {
  if (user.role === "admin") return true;
  return resourceUserId === user.sub;
}
