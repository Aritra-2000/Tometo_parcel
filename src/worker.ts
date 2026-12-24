import * as dispatchService from "./modules/dispatch/service";
import { config } from "./config";
import { query } from "./db";
import { logger } from "./common/logger";
import { setRiderOffline, getStaleRiderIdsDb } from "./modules/riders/repo";
import { cancelOffersForOrder } from "./modules/dispatch/repo";
import { enqueueDispatch, clearQueues } from "./queue";
import { isEntryPoint } from "./common/entry";

let offlineInterval: NodeJS.Timeout | null = null;
let expirySweepInterval: NodeJS.Timeout | null = null;
let readySweepInterval: NodeJS.Timeout | null = null;

export async function sweepOfflineRidersNow() {
  await sweepOfflineRiders();
}

async function sweepOfflineRiders() {
  const threshold = config.riderOfflineAfterSeconds;
  const offlineRiders = await getStaleRiderIdsDb(threshold);

  for (const riderId of offlineRiders) {
    await setRiderOffline(riderId);

    const pendingOffersRes = await query(
      `SELECT order_id FROM offers WHERE rider_id = $1 AND status = 'PENDING'`,
      [riderId],
    );
    for (const po of pendingOffersRes.rows) {
      await cancelOffersForOrder(po.order_id);
      enqueueDispatch(po.order_id, 0);
    }
  }
  if (offlineRiders.length > 0) {
    logger.info({ count: offlineRiders.length }, "swept offline riders");
  }
}

async function sweepExpiredOffersJob() {
  try {
    const count = await dispatchService.sweepExpiredOffers();
    if (count > 0) logger.info({ count }, "swept expired offers");
  } catch (err) {
    logger.error({ err }, "expired offer sweep failed");
  }
}

async function sweepReadyUnassignedJob() {
  try {
    const count = await dispatchService.sweepReadyUnassigned();
    // Debug, not info: a READY order waiting for a rider is a normal state,
    // and this sweeper runs every 5s — info level floods the logs.
    if (count > 0) logger.debug({ count }, "re-dispatched ready-unassigned orders");
  } catch (err) {
    logger.error({ err }, "ready-unassigned sweep failed");
  }
}

export async function startWorker() {
  if (offlineInterval) return;

  offlineInterval = setInterval(sweepOfflineRiders, 10000);
  expirySweepInterval = setInterval(sweepExpiredOffersJob, 5000);
  readySweepInterval = setInterval(sweepReadyUnassignedJob, 5000);

  offlineInterval.unref();
  expirySweepInterval.unref();
  readySweepInterval.unref();

  logger.info("Tomato Live background sweepers started");
}

export async function stopWorker() {
  if (offlineInterval) {
    clearInterval(offlineInterval);
    offlineInterval = null;
  }
  if (expirySweepInterval) {
    clearInterval(expirySweepInterval);
    expirySweepInterval = null;
  }
  if (readySweepInterval) {
    clearInterval(readySweepInterval);
    readySweepInterval = null;
  }
  clearQueues();
}

if (isEntryPoint(import.meta.url)) {
  startWorker().catch((err) => {
    logger.fatal({ err }, "failed to start worker");
    process.exit(1);
  });
}
