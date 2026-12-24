import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { transaction } from "../../db";
import { config } from "../../config";
import { AppError, ErrorCodes } from "../../common/errors";

const router = Router();

function makeToken(userId: string, role: string): string {
  return jwt.sign({ sub: userId, role }, config.jwtSecret, { expiresIn: "7d" });
}

router.post("/actors", async (req, res, next) => {
  if (!config.evalEnabled) {
    return res.status(404).json({ error: { code: ErrorCodes.NOT_FOUND, message: "Not found" } });
  }
  try {
    const { riders = 100, restaurants = 5, customers = 20, near, rider_capacity = 2 } = req.body as {
      riders?: number;
      restaurants?: number;
      customers?: number;
      near: { lat: number; lng: number };
      rider_capacity?: number;
    };
    if (!near || typeof near.lat !== "number" || typeof near.lng !== "number") {
      throw new AppError(400, ErrorCodes.VALIDATION_ERROR, "near {lat,lng} required");
    }
    if (!Number.isInteger(riders) || !Number.isInteger(restaurants) || !Number.isInteger(customers) ||
        riders < 0 || restaurants < 0 || customers < 0) {
      throw new AppError(400, ErrorCodes.VALIDATION_ERROR, "invalid counts");
    }

    const tokens = { riders: [] as any[], restaurants: [] as any[], customers: [] as any[] };

    await transaction(async (client) => {
      // All eval actors share the same known password; hash once instead of per user.
      const passwordHash = await bcrypt.hash("password123", 10);

      const insertUsersBatch = async (count: number, role: string, prefix: string): Promise<string[]> => {
        if (count <= 0) return [];
        const values: string[] = [];
        const params: unknown[] = [];
        for (let i = 0; i < count; i++) {
          const b = i * 3;
          values.push(`($${b + 1}, $${b + 2}, $${b + 3})`);
          params.push(`${prefix}_${Date.now()}_${i}_${Math.random().toString(36).slice(2)}@tomato.test`, passwordHash, role);
        }
        const res = await client.query(
          `INSERT INTO users (email, password_hash, role) VALUES ${values.join(", ")} RETURNING id`,
          params,
        );
        return res.rows.map((r) => r.id as string);
      };

      const riderUserIds = await insertUsersBatch(riders, "rider", "rider");
      const restaurantUserIds = await insertUsersBatch(restaurants, "restaurant", "rest");
      const customerUserIds = await insertUsersBatch(customers, "customer", "cust");

      const latOffset = () => Math.random() * 0.036 - 0.018;

      // Profiles: id == user id so order.customer_id/restaurant_id/rider_id match token sub.
      const insertRidersBatch = async (ids: string[], count: number) => {
        const n = Math.min(count, ids.length);
        if (n <= 0) return;
        const riderValues: string[] = [];
        const riderParams: unknown[] = [];
        ids.slice(0, n).forEach((id, i) => {
          const b = i * 4;
          riderValues.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, 'OFFLINE')`);
          riderParams.push(id, id, `rider_${i}`, rider_capacity);
        });
        // riders has no lat/lng columns; coordinates live in rider_locations.
        await client.query(
          `INSERT INTO riders (id, user_id, name, capacity, status) VALUES ${riderValues.join(", ")}`,
          riderParams,
        );

        const locValues: string[] = [];
        const locParams: unknown[] = [];
        ids.slice(0, n).forEach((id, i) => {
          const b = i * 3;
          locValues.push(`($${b + 1}, $${b + 2}, $${b + 3}, now())`);
          locParams.push(id, near.lat + latOffset(), near.lng + latOffset());
        });
        await client.query(
          `INSERT INTO rider_locations (rider_id, lat, lng, ts) VALUES ${locValues.join(", ")}`,
          locParams,
        );
        await client.query(
          `UPDATE riders SET status = 'ONLINE' WHERE id = ANY($1::uuid[])`,
          [ids.slice(0, n)],
        );
        for (let i = 0; i < n; i++) {
          tokens.riders.push({ id: ids[i], token: makeToken(ids[i], "rider"), capacity: rider_capacity });
        }
      };

      const insertRestaurantsBatch = async (ids: string[], count: number) => {
        const n = Math.min(count, ids.length);
        if (n <= 0) return;
        const values: string[] = [];
        const params: unknown[] = [];
        ids.slice(0, n).forEach((id, i) => {
          const b = i * 5;
          values.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5})`);
          params.push(id, id, `rest_${i}`, near.lat + latOffset(), near.lng + latOffset());
        });
        await client.query(
          `INSERT INTO restaurants (id, user_id, name, lat, lng) VALUES ${values.join(", ")}`,
          params,
        );
        for (let i = 0; i < n; i++) {
          tokens.restaurants.push({ id: ids[i], token: makeToken(ids[i], "restaurant") });
        }
      };

      const insertCustomersBatch = async (ids: string[], count: number) => {
        const n = Math.min(count, ids.length);
        if (n <= 0) return;
        const values: string[] = [];
        const params: unknown[] = [];
        ids.slice(0, n).forEach((id, i) => {
          const b = i * 3;
          values.push(`($${b + 1}, $${b + 2}, $${b + 3})`);
          params.push(id, id, `customer_${i}`);
        });
        await client.query(
          `INSERT INTO customers (id, user_id, name) VALUES ${values.join(", ")}`,
          params,
        );
        for (let i = 0; i < n; i++) {
          tokens.customers.push({ id: ids[i], token: makeToken(ids[i], "customer") });
        }
      };

      await insertRidersBatch(riderUserIds, riders);
      await insertRestaurantsBatch(restaurantUserIds, restaurants);
      await insertCustomersBatch(customerUserIds, customers);
    });

    res.json(tokens);
  } catch (err) {
    next(err);
  }
});

export default router;
