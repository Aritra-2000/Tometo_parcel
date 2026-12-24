import type { NextFunction, Request, RequestHandler, Response } from "express";
import jwt from "jsonwebtoken";
import { config } from "../config";
import { AppError, ErrorCodes } from "./errors";

/**
 * Bonus feature (spec §17): in-memory token-bucket style rate limiting.
 *
 * - Fixed-window buckets keyed by authenticated user id (`sub`) when a valid
 *   Bearer token is present, otherwise by client IP.
 * - General routes: RATE_LIMIT_PER_MINUTE (default 300/min).
 * - Rider location pings get a much higher bucket
 *   (RATE_LIMIT_LOCATION_PER_MINUTE, default 1800/min) in a separate bucket,
 *   so pings never eat the general budget.
 * - /health and the payment webhook are exempt (the webhook is already
 *   authenticated by HMAC and comes from a shared provider IP).
 * - Over the limit: standard error format, 429 RATE_LIMITED + Retry-After.
 *
 * Single-process by design (same constraint as the SSE/queue in-memory state).
 */

const EXEMPT_PATHS = new Set(["/health", "/api/payments/webhook"]);
const LOCATION_PING_RE = /^\/api\/riders\/[^/]+\/location$/;

function clientKey(req: Request): string {
  const auth = req.headers.authorization;
  if (auth?.startsWith("Bearer ")) {
    try {
      const payload = jwt.verify(auth.slice(7), config.jwtSecret) as { sub?: string };
      if (payload?.sub) return `user:${payload.sub}`;
    } catch {
      // Invalid/expired token: fall back to IP bucket; auth middleware will 401.
    }
  }
  return `ip:${req.ip ?? req.socket?.remoteAddress ?? "unknown"}`;
}

type Bucket = { count: number; resetAt: number };

export interface RateLimitOptions {
  limit?: number;
  locationLimit?: number;
  windowMs?: number;
}

export function createRateLimiter(options: RateLimitOptions = {}): RequestHandler {
  const limit = options.limit ?? config.rateLimitPerMinute;
  const locationLimit = options.locationLimit ?? config.rateLimitLocationPerMinute;
  const windowMs = options.windowMs ?? 60_000;
  const buckets = new Map<string, Bucket>();

  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === "OPTIONS" || EXEMPT_PATHS.has(req.path)) return next();

    const isLocationPing = req.method === "POST" && LOCATION_PING_RE.test(req.path);
    const effectiveLimit = isLocationPing ? locationLimit : limit;
    const key = `${clientKey(req)}:${isLocationPing ? "location" : "general"}`;
    const now = Date.now();

    // Opportunistic cleanup so the map cannot grow without bound.
    if (buckets.size > 10_000) {
      for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
    }

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;

    res.setHeader("X-RateLimit-Limit", String(effectiveLimit));
    res.setHeader("X-RateLimit-Remaining", String(Math.max(effectiveLimit - bucket.count, 0)));
    res.setHeader("X-RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > effectiveLimit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSeconds));
      return next(
        new AppError(429, ErrorCodes.RATE_LIMITED, "Too many requests, please retry later", {
          retry_after_seconds: retryAfterSeconds,
        }),
      );
    }
    return next();
  };
}

export const rateLimitMiddleware = createRateLimiter();
