# Tomato Live — Order Dispatch & Live Tracking Backend

Node.js 20+ / TypeScript (strict) · Express 4 · PostgreSQL 16 · In-memory geo/queue/SSE · JWT auth · Zod validation · OpenAPI (`/docs`).

No Redis or Docker required — runs as a single lightweight Node.js process connected to PostgreSQL.

The API is the deliverable. A frontend is optional.

---

## 1. Quick start

Prerequisites:
- Node.js 20+
- PostgreSQL 16 (local installation or hosted database)

```bash
cp .env.example .env   # set DATABASE_URL to your Postgres instance
npm install
npm run migrate        # apply migrations/001_schema.sql
npm run dev            # starts API + background dispatch & sweepers
```

Production build:

```bash
npm run build
npm start
```

Then:

- API: http://localhost:3000
- Docs (OpenAPI + Swagger UI): http://localhost:3000/docs
- OpenAPI JSON: http://localhost:3000/docs.json
- Health: http://localhost:3000/health

Enable eval hooks: set `EVAL_ENABLED=true` (already in `.env.example`). Without it, `POST /api/eval/actors` returns 404.

Seeded admin (on boot): `admin@tomato.test` / `admin-secret` (role `admin`).

Webhook secret used by the mock/grading flow: `PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test`.

### Env vars

| Var | Default | Notes |
|---|---|---|
| `PORT` | 3000 | HTTP port |
| `DATABASE_URL` | postgres://tomato:tomato@localhost:5432/tomato | Postgres connection string |
| `JWT_SECRET` | change-me | JWT signing secret |
| `EVAL_ENABLED` | false | Enables `POST /api/eval/actors` |
| `PAYMENT_WEBHOOK_SECRET` | whsec_aiopen_r2_test | HMAC secret for webhooks |
| `WEBHOOK_TOLERANCE_SECONDS` | 300 | Max webhook age |
| `OFFER_TTL_SECONDS` | 30 | Offer lifetime |
| `DISPATCH_RADIUS_METERS` | 5000 | Dispatch search radius |
| `RIDER_OFFLINE_AFTER_SECONDS` | 60 | Offline detection window |
| `RIDER_AVG_SPEED_KMPH` | 20 | ETA speed |
| `ANTHROPIC_API_KEY` | (empty) | Optional; support falls back to deterministic mode |
| `RATE_LIMIT_PER_MINUTE` | 300 | Bonus rate limit per user/IP (429 + `Retry-After`) |
| `RATE_LIMIT_LOCATION_PER_MINUTE` | 1800 | Higher bucket for rider location pings |

---

## 2. Architecture & module map

Single Node.js process (`src/server.ts`) hosting both the HTTP/SSE API and the background dispatch/sweeper loops (`src/worker.ts`).

```
Client ──HTTP/SSE──► Express API (src/server.ts)
                        │  auth(JWT) → zod → service (rules) → repo (SQL)
                        │                        ├─ Postgres (users, orders, offers, riders, idempotency, payment_events)
                        │                        ├─ In-memory store (src/store.ts: rider locations, active orders, tried riders)
                        │                        └─ In-process scheduler (src/queue.ts: dispatch retries, offer expiry timers)
                        ├─ Background sweepers (offline riders 10s, expired offers 5s, ready-unassigned 5s)
                        └─ SSE gateway (src/common/sse.ts) ─► direct in-memory broadcast to connected clients
```

Modules under `src/modules/`: `auth`, `orders`, `payments`, `riders`, `dispatch`, `tracking`, `support`, `eval`, `docs`.

Hot path (location ping) updates the in-memory `Map` directly and only writes to Postgres when a rider transitions from `OFFLINE` to `ONLINE`. Dispatch runs asynchronously via the in-process scheduler (`src/queue.ts`).

---

## 3. SSE contract (`GET /api/orders/:id/track`)

Auth: `Authorization: Bearer <jwt>` **or** `?token=<jwt>` (EventSource can't set headers). Only the order's customer and admins may subscribe.

On connect the server immediately sends a `snapshot`, then streams. Heartbeat comment `: ping` every 15s.

```
event: snapshot       data: { order_id, status, rider: {lat,lng,ts}|null, eta_seconds|null, phase }
event: status         data: { order_id, status, at }
event: rider_assigned data: { order_id, rider_id, offer_id }
event: location       data: { order_id, lat, lng, ts, eta_seconds, phase }
```

`curl -N` example:

```bash
curl -N -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/orders/<ORDER_ID>/track
# or browser-friendly:
curl -N "http://localhost:3000/api/orders/<ORDER_ID>/track?token=$TOKEN"
```

### ETA

- `phase = to_restaurant` (status `READY`, rider assigned): `haversine(rider, pickup) / speed`.
- `phase = to_customer` (`PICKED_UP`): `haversine(rider, drop) / speed`.
- `speed = RIDER_AVG_SPEED_KMPH` (default 20) × road factor 1.3. Floor at 30s. Before pickup add remaining prep time if known.

---

## 4. API summary (see `/docs` for the full OpenAPI spec)

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/health` | — | Health check `{ status: "ok" }` |
| POST | `/api/auth/login` | — | `{email,password}` → `{token,role,id}` |
| POST | `/api/auth/signup` | — | `{email,password,role,name[,lat,lng]}` → `201 {token,role,id}`; role ∈ customer/restaurant/rider (admin is seeded only, cannot self-register) |
| GET | `/api/auth/me` | any | Current user profile |
| POST | `/api/eval/actors` | — | `EVAL_ENABLED=true`; returns pre-minted tokens |
| GET | `/api/orders` | customer/admin | List orders |
| POST | `/api/orders` | customer | `Idempotency-Key` required; `201`/`200` replay |
| GET | `/api/orders/:id` | owner/restaurant/rider/admin | Order details |
| POST | `/api/orders/:id/status` | role-dependent | body `{status}` |
| GET | `/api/orders/:id/track` | customer/admin | SSE |
| POST | `/api/riders/:id/location` | rider/admin | In-memory update → `204` |
| GET | `/api/riders/:id/location` | authenticated | Latest rider location |
| GET | `/api/riders/:id/offers` | rider/admin | `{offers:[{offer_id,order_id,expires_at}]}` |
| POST | `/api/riders/:id/offers/:offerId/accept` | rider/admin | Assign rider to order |
| POST | `/api/payments/webhook` | — | HMAC signed |
| POST | `/api/payments/mock/charge` | admin | Triggers signed webhook |
| POST | `/api/support/ask` | customer/admin | Grounded answer + `order_status` |
| GET | `/api/admin/orders/:id/delay` | admin | Classified delay reason |

Single error format everywhere (404/401/500 included):

```json
{ "error": { "code": "ILLEGAL_TRANSITION", "message": "Cannot move order from PLACED to PICKED_UP", "details": {"from":"PLACED","to":"PICKED_UP"}, "request_id": "uuid" } }
```

---

## 5. Design answers

**How do you prevent double assignment?**
A partial unique index `one_live_offer_per_order` on `offers(order_id) WHERE status IN ('PENDING','ACCEPTED')` makes a second live offer physically impossible. Accept and dispatch additionally use conditional `UPDATE ... WHERE <guard> RETURNING` (`orders.rider_id IS NULL AND status='READY'`, `riders.active_load < capacity`), and the `active_load` `CHECK` constraint is a backstop.

**What if a rider accepts after the timeout?**
`expires_at > now()` is evaluated by PostgreSQL in the same conditional `UPDATE offers ... WHERE status='PENDING' AND expires_at > now()` as the accept. A late accept deterministically fails with `409 OFFER_EXPIRED` even if the expiry timer hasn't fired yet.

**How does location tracking work without Redis?**
Rider pings update an in-memory `Map` (`src/store.ts`) in O(1) time. Nearby rider lookup computes distances with Haversine across fresh in-memory riders. Active SSE subscribers receive updates via direct in-memory broadcast (`src/common/sse.ts`).

---

## 6. Trade-offs / known limitations

- Designed for **single-instance deployment**: in-memory locations, job timers, and SSE clients are local to the process and reset on restart. (All authoritative state — users, orders, offers, payments, idempotency — stays in PostgreSQL.)
- Periodic DB sweepers (`offline riders`, `expired offers`, `ready unassigned orders`) provide recovery after restart for pending offers and unassigned `READY` orders.
- AI support uses the Anthropic API when `ANTHROPIC_API_KEY` is set, otherwise a deterministic template built from the same tools.
- Delay classification is heuristic (timestamps with thresholds), not ML.

---

## 7. Tests & simulator

- Unit (no DB required): state machine table, HMAC verify, ETA, haversine.
  ```bash
  npx vitest run test/unit
  ```
- Integration (requires PostgreSQL via `DATABASE_URL`): idempotency, dispatch race, capacity race, double accept, offline sweep, payments webhook, support.
  ```bash
  npm test
  ```
- Simulator (with server running and `EVAL_ENABLED=true`):
  ```bash
  npm run simulate
  ```
 PostgreSQL via `DATABASE_URL`): idempotency, dispatch race, capacity race, double accept, offline sweep, payments webhook, support.
  ```bash
  npm test
  ```
- Simulator (with server running and `EVAL_ENABLED=true`):
  ```bash
  npm run simulate
  ```
