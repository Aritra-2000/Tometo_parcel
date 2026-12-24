import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { haversineMeters, computeETA } from "../../src/modules/tracking/service";

describe("haversineMeters", () => {
  it("returns ~0 for same point", () => {
    expect(haversineMeters(12.97, 77.59, 12.97, 77.59)).toBeLessThan(1);
  });

  it("computes approximate km distance", () => {
    // ~0.1 degree latitude ≈ 11 km
    const d = haversineMeters(28.6139, 77.2090, 28.7139, 77.2090);
    expect(d).toBeGreaterThan(10000);
    expect(d).toBeLessThan(12000);
  });
});

describe("computeETA", () => {
  it("floors at 30s", () => {
    const eta = computeETA("to_restaurant", 0, 0, 0.0001, 0, 0, 0, 0);
    expect(eta.eta_seconds).toBe(30);
  });

  it("increases with distance", () => {
    const near = computeETA("to_customer", 0, 0, 0, 0, 0.001, 0, 0);
    const far = computeETA("to_customer", 0, 0, 0, 0, 0.1, 0, 0);
    expect(far.eta_seconds).toBeGreaterThan(near.eta_seconds);
  });

  it("uses to_customer when picked up and to_restaurant when ready", () => {
    const a = computeETA("to_restaurant", 0, 0, 1, 1, 2, 2, 0);
    const b = computeETA("to_customer", 0, 0, 1, 1, 2, 2, 0);
    expect(a.phase).toBe("to_restaurant");
    expect(b.phase).toBe("to_customer");
  });

  it("adds prep time when to_restaurant", () => {
    const noPrep = computeETA("to_restaurant", 0, 0, 0, 0, 0, 0, 0);
    const withPrep = computeETA("to_restaurant", 0, 0, 0, 0, 0, 0, 600);
    expect(withPrep.eta_seconds).toBeGreaterThan(noPrep.eta_seconds);
  });
});
