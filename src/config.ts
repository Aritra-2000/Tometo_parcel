import "dotenv/config";

export function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
}

export function optional(name: string, fallback: string): string {
  return process.env[name] ?? fallback;
}

export function optionalInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return parsed;
}

export const config = {
  port: optionalInt("PORT", 3000),
  databaseUrl: required("DATABASE_URL"),
  jwtSecret: required("JWT_SECRET"),
  evalEnabled: optional("EVAL_ENABLED", "false") === "true",
  paymentWebhookSecret: required("PAYMENT_WEBHOOK_SECRET"),
  webhookToleranceSeconds: optionalInt("WEBHOOK_TOLERANCE_SECONDS", 300),
  offerTtlSeconds: optionalInt("OFFER_TTL_SECONDS", 30),
  dispatchRadiusMeters: optionalInt("DISPATCH_RADIUS_METERS", 5000),
  riderOfflineAfterSeconds: optionalInt("RIDER_OFFLINE_AFTER_SECONDS", 60),
  riderAvgSpeedKmph: optionalInt("RIDER_AVG_SPEED_KMPH", 20),
  // Bonus rate limiting (spec §17): per-user/IP fixed window, 429 + Retry-After.
  rateLimitPerMinute: optionalInt("RATE_LIMIT_PER_MINUTE", 300),
  rateLimitLocationPerMinute: optionalInt("RATE_LIMIT_LOCATION_PER_MINUTE", 1800),
  nodeEnv: optional("NODE_ENV", "development"),
};
