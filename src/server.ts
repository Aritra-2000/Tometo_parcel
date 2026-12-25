import express, { Application, NextFunction, Request, Response } from "express";
import { config } from "./config";
import { logger } from "./common/logger";
import { errorResponse, requestIdMiddleware } from "./common/errors";
import { rateLimitMiddleware } from "./common/ratelimit";
import { closeDb, pool } from "./db";
import { startWorker, stopWorker } from "./worker";
import { isEntryPoint } from "./common/entry";
import docsRouter from "./modules/docs/routes";
import { seedAdmin } from "./modules/auth/service";
import routes from "./routes";

const app: Application = express();

app.use(requestIdMiddleware);
app.use(rateLimitMiddleware);
app.use(express.json({ verify: (req, _res, buf) => { (req as any).rawBody = buf; } }));
app.use(express.urlencoded({ extended: true }));

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok" });
});

app.use("/", docsRouter);
app.use("/api", routes);

app.use((req: Request, res: Response) => {
  res.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: "Route not found",
      details: undefined,
      request_id: (req as any).requestId ?? crypto.randomUUID(),
    },
  });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const requestId = (_req as any).requestId ?? crypto.randomUUID();
  const { statusCode, body } = errorResponse(err, requestId);
  logger.error({ err, requestId, statusCode }, "request error");
  res.status(statusCode).json(body);
});

export function buildApp(): Application {
  return app;
}

let server: ReturnType<typeof app.listen> | null = null;

export async function start() {
  console.log("[startup] connecting database");
  await pool.query("SELECT 1");
  console.log("[startup] database connected");

  // Seed admin on boot
  try {
    await seedAdmin();
  } catch (err) {
    logger.warn({ err }, "admin seeding failed (non-fatal)");
  }

  // Start background sweepers in the same process (no separate worker/Redis needed)
    await startWorker();

  server = app.listen(config.port, () => {
    logger.info({ port: config.port }, `Tomato Live API listening on :${config.port}`);
  });
  return server;
}

export async function stop() {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
  }
    await stopWorker();
    await closeDb();
}

if (isEntryPoint(import.meta.url)) {
  start().catch((err) => {
    logger.fatal({ err }, "failed to start");
    process.exit(1);
  });
}

export default app;