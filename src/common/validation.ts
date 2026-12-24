import { NextFunction, Request, Response } from "express";
import { ZodSchema } from "zod";
import { AppError, ErrorCodes } from "../common/errors";

export function validateBody(schema: ZodSchema) {
  return (req: Request, res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      next(
        new AppError(
          400,
          ErrorCodes.VALIDATION_ERROR,
          "Invalid request body",
          { issues: result.error.flatten().fieldErrors },
        ),
      );
      return;
    }
    req.body = result.data;
    next();
  };
}
