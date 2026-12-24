import { describe, it, expect } from "vitest";
import { canTransition, STATUSES, computeTotal } from "../../src/modules/orders/service";

const ALL_ROLES = ["customer", "restaurant", "rider", "admin"];

describe("canTransition", () => {
  it("has a valid expected outcome for every (from,to,role) combination", () => {
    const expected: Record<string, Record<string, string[]>> = {
      PLACED: { ACCEPTED: ["restaurant", "admin"], CANCELLED: ["customer", "restaurant", "admin"] },
      ACCEPTED: { READY: ["restaurant"], CANCELLED: ["customer", "restaurant", "admin"] },
      READY: { PICKED_UP: ["rider"], CANCELLED: ["restaurant", "admin"] },
      PICKED_UP: { DELIVERED: ["rider"] },
      DELIVERED: {},
      CANCELLED: {},
    };

    for (const from of STATUSES) {
      for (const to of STATUSES) {
        for (const role of ALL_ROLES) {
          const should = expected[from]?.[to]?.includes(role) ?? false;
          expect(canTransition(from, to, role), `${from}->${to} as ${role}`).toBe(should);
        }
      }
    }
  });

  it("allows full happy path for restaurant and rider", () => {
    expect(canTransition("PLACED", "ACCEPTED", "restaurant")).toBe(true);
    expect(canTransition("ACCEPTED", "READY", "restaurant")).toBe(true);
    expect(canTransition("READY", "PICKED_UP", "rider")).toBe(true);
    expect(canTransition("PICKED_UP", "DELIVERED", "rider")).toBe(true);
  });

  it("prevents illegal transitions", () => {
    expect(canTransition("PLACED", "READY", "restaurant")).toBe(false);
    expect(canTransition("PICKED_UP", "CANCELLED", "rider")).toBe(false);
    expect(canTransition("DELIVERED", "PLACED", "admin")).toBe(false);
    expect(canTransition("PLACED", "PICKED_UP", "rider")).toBe(false);
  });
});

describe("computeTotal", () => {
  it("sums price*qty", () => {
    const total = computeTotal([
      { name: "Margherita", price: 299, qty: 2 },
      { name: "Bottle", price: 50, qty: 1 },
    ]);
    expect(total).toBe(299 * 2 + 50);
  });
});
