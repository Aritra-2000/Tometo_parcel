import type { RequestHandler } from "express";

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

export const ErrorCodes = {
  VALIDATION_ERROR: "VALIDATION_ERROR",
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  ILLEGAL_TRANSITION: "ILLEGAL_TRANSITION",
  PAYMENT_REQUIRED: "PAYMENT_REQUIRED",
  OFFER_EXPIRED: "OFFER_EXPIRED",
  OFFER_TAKEN: "OFFER_TAKEN",
  RIDER_AT_CAPACITY: "RIDER_AT_CAPACITY",
  IDEMPOTENCY_CONFLICT: "IDEMPOTENCY_CONFLICT",
  INVALID_SIGNATURE: "INVALID_SIGNATURE",
  STALE_WEBHOOK: "STALE_WEBHOOK",
  RATE_LIMITED: "RATE_LIMITED",
  EMAIL_TAKEN: "EMAIL_TAKEN",
  INTERNAL: "INTERNAL",
} as const;

export function errorResponse(err: unknown, requestId: string) {
  if (err instanceof AppError) {
    return {
      statusCode: err.statusCode,
      body: {
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
          request_id: requestId,
        },
      },
    };
  }

  const message = err instanceof Error ? err.message : "Internal server error";
  return {
    statusCode: 500,
    body: {
      error: {
        code: ErrorCodes.INTERNAL,
        message,
        details: undefined,
        request_id: requestId,
      },
    },
  };
}

export const requestIdMiddleware: RequestHandler = (req, res, next) => {
  const requestId = (req.headers["x-request-id"] as string) || crypto.randomUUID();
  (req as { requestId?: string }).requestId = requestId;
  res.setHeader("X-Request-Id", requestId);
  next();
};

declare global {
  interface Request {
    requestId?: string;
  }
}
