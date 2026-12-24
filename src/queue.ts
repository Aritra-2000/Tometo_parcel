// Simple in-process job scheduler replacing BullMQ/Redis.

const pendingDispatch = new Set<string>();
const dispatchTimers = new Map<string, NodeJS.Timeout>();
const expiryTimers = new Map<string, NodeJS.Timeout>();

const MAX_DISPATCH_ATTEMPTS = 3;

export function enqueueDispatch(orderId: string, attempt = 0): boolean {
  if (pendingDispatch.has(orderId) && attempt === 0) return false;
  pendingDispatch.add(orderId);

  const delayMs = attempt === 0 ? 0 : Math.pow(2, attempt) * 1000;

  const existing = dispatchTimers.get(orderId);
  if (existing) clearTimeout(existing);

  const timer = setTimeout(async () => {
    dispatchTimers.delete(orderId);
    try {
      const { runDispatch } = await import("./modules/dispatch/service");
      const result = await runDispatch(orderId);
      if (!result.dispatched && result.reason === "no_available_rider" && attempt + 1 < MAX_DISPATCH_ATTEMPTS) {
        enqueueDispatch(orderId, attempt + 1);
        return;
      }
      pendingDispatch.delete(orderId);
    } catch {
      if (attempt + 1 < MAX_DISPATCH_ATTEMPTS) {
        enqueueDispatch(orderId, attempt + 1);
      } else {
        pendingDispatch.delete(orderId);
      }
    }
  }, delayMs);

  timer.unref();
  dispatchTimers.set(orderId, timer);
  return true;
}

export function enqueueOfferExpiry(offerId: string, delayMs: number): void {
  const existing = expiryTimers.get(offerId);
  if (existing) clearTimeout(existing);

  const timer = setTimeout(async () => {
    expiryTimers.delete(offerId);
    try {
      const { expireOffer } = await import("./modules/dispatch/service");
      await expireOffer(offerId);
    } catch {
      // Sweeper handles retries if a DB error occurs.
    }
  }, Math.max(0, delayMs));

  timer.unref();
  expiryTimers.set(offerId, timer);
}

export function cancelOfferExpiry(offerId: string): void {
  const timer = expiryTimers.get(offerId);
  if (timer) {
    clearTimeout(timer);
    expiryTimers.delete(offerId);
  }
}

export function clearQueues(): void {
  for (const timer of dispatchTimers.values()) clearTimeout(timer);
  dispatchTimers.clear();
  pendingDispatch.clear();

  for (const timer of expiryTimers.values()) clearTimeout(timer);
  expiryTimers.clear();
}
