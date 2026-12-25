import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import request from "supertest";
import app from "../../src/server";
import { resetDb, ensureSchema, closeAll } from "../helpers";

const uniq = () => `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

describe("auth signup", () => {
  beforeAll(async () => {
    await ensureSchema();
    await resetDb();
  });
  beforeEach(async () => {
    await resetDb();
  });
  afterAll(async () => {
    await closeAll();
  });

  it("customer signup -> 201 {token,role,id}, token works on /me, password logs in", async () => {
    const email = `cust_${uniq()}@example.com`;
    const res = await request(app)
      .post("/api/auth/signup")
      .send({ email, password: "password123", role: "customer", name: "Casey Customer" })
      .expect(201);
    expect(res.body.role).toBe("customer");
    expect(res.body.id).toBeTruthy();
    expect(res.body.token).toBeTruthy();

    const me = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${res.body.token}`)
      .expect(200);
    expect(me.body.id).toBe(res.body.id);
    expect(me.body.email).toBe(email);

    const login = await request(app)
      .post("/api/auth/login")
      .send({ email, password: "password123" })
      .expect(200);
    expect(login.body.id).toBe(res.body.id);
  });

  it("duplicate email -> 409 EMAIL_TAKEN", async () => {
    const email = `dup_${uniq()}@example.com`;
    await request(app)
      .post("/api/auth/signup")
      .send({ email, password: "password123", role: "customer", name: "First" })
      .expect(201);
    const res = await request(app)
      .post("/api/auth/signup")
      .send({ email, password: "password123", role: "customer", name: "Second" })
      .expect(409);
    expect(res.body.error.code).toBe("EMAIL_TAKEN");
  });

  it("weak password -> 400 VALIDATION_ERROR", async () => {
    const res = await request(app)
      .post("/api/auth/signup")
      .send({ email: `weak_${uniq()}@example.com`, password: "short", role: "customer", name: "Weak" })
      .expect(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("role=admin cannot self-register -> 400", async () => {
    const res = await request(app)
      .post("/api/auth/signup")
      .send({ email: `admin_${uniq()}@example.com`, password: "password123", role: "admin", name: "Sneaky" })
      .expect(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("restaurant signup requires lat/lng; with coords -> 201 and can login", async () => {
    const email = `rest_${uniq()}@example.com`;
    await request(app)
      .post("/api/auth/signup")
      .send({ email, password: "password123", role: "restaurant", name: "NoCoords" })
      .expect(400);

    const res = await request(app)
      .post("/api/auth/signup")
      .send({ email, password: "password123", role: "restaurant", name: "GoodFood", lat: 12.97, lng: 77.59 })
      .expect(201);
    expect(res.body.role).toBe("restaurant");

    await request(app)
      .post("/api/auth/login")
      .send({ email, password: "password123" })
      .expect(200);
  });

  it("rider signup -> profile exists, can ping location (204) and read it back", async () => {
    const res = await request(app)
      .post("/api/auth/signup")
      .send({ email: `rider_${uniq()}@example.com`, password: "password123", role: "rider", name: "Ravi Rider", capacity: 3 })
      .expect(201);
    expect(res.body.role).toBe("rider");

    await request(app)
      .post(`/api/riders/${res.body.id}/location`)
      .set("Authorization", `Bearer ${res.body.token}`)
      .send({ lat: 12.97, lng: 77.59 })
      .expect(204);

    const loc = await request(app)
      .get(`/api/riders/${res.body.id}/location`)
      .set("Authorization", `Bearer ${res.body.token}`)
      .expect(200);
    expect(Number(loc.body.lat)).toBe(12.97);
    expect(Number(loc.body.lng)).toBe(77.59);
  });
});
