import bcrypt from "bcryptjs";
import { query } from "../../db";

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
