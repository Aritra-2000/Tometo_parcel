import bcrypt from "bcryptjs";
import { query, transaction } from "../../db";

export async function findUserByEmail(email: string) {
  const res = await query(
    `SELECT id, email, password_hash, role FROM users WHERE email = $1`,
    [email],
  );
  return res.rows[0] ?? null;
}

export async function createUser(email: string, passwordHash: string, role: string) {
  const res = await query(
    `INSERT INTO users (email, password_hash, role)
     VALUES ($1, $2, $3)
     RETURNING id, email, role`,
    [email, passwordHash, role],
  );
  return res.rows[0];
}

export interface SignupProfileInput {
  email: string;
  passwordHash: string;
  role: "customer" | "restaurant" | "rider";
  name: string;
  lat?: number;
  lng?: number;
  capacity?: number;
}

/**
 * Create the user AND their role profile in one transaction.
 * Profile id == user id, so the JWT `sub` directly matches
 * customers.id / restaurants.id / riders.id (the invariant the rest of the
 * API — order ownership, rider location checks — relies on).
 */
export async function createUserWithProfile(input: SignupProfileInput) {
  return transaction(async (client) => {
    const userRes = await client.query(
      `INSERT INTO users (email, password_hash, role) VALUES ($1, $2, $3)
       RETURNING id, email, role`,
      [input.email, input.passwordHash, input.role],
    );
    const user = userRes.rows[0];

    if (input.role === "customer") {
      await client.query(
        `INSERT INTO customers (id, user_id, name) VALUES ($1, $2, $3)`,
        [user.id, user.id, input.name],
      );
    } else if (input.role === "restaurant") {
      await client.query(
        `INSERT INTO restaurants (id, user_id, name, lat, lng) VALUES ($1, $2, $3, $4, $5)`,
        [user.id, user.id, input.name, input.lat, input.lng],
      );
    } else {
      await client.query(
        `INSERT INTO riders (id, user_id, name, capacity, status) VALUES ($1, $2, $3, $4, 'OFFLINE')`,
        [user.id, user.id, input.name, input.capacity ?? 2],
      );
    }
    return user;
  });
}

export async function findUserById(id: string) {
  const res = await query(
    `SELECT id, email, role FROM users WHERE id = $1`,
    [id],
  );
  return res.rows[0] ?? null;
}

export async function ensureAdmin() {
  const adminEmail = "admin@tomato.test";
  const existing = await findUserByEmail(adminEmail);
  if (existing) return existing;
  const hash = await bcrypt.hash("admin-secret", 10);
  return createUser(adminEmail, hash, "admin");
}