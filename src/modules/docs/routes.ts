import { Router } from "express";
import swaggerUi from "swagger-ui-express";

const spec = {
  openapi: "3.0.3",
  info: {
    title: "Tomato Live API",
    version: "1.0.0",
    description:
      "Order dispatch & live tracking backend. SSE streaming documented per endpoint. Auth via Bearer JWT or ?token= for SSE.",
  },
  servers: [{ url: "/" }],
  components: {
    securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" } },
    schemas: {
      Error: {
        type: "object",
        properties: {
          error: {
            type: "object",
            properties: {
              code: { type: "string" },
              message: { type: "string" },
              details: { type: "object" },
              request_id: { type: "string" },
            },
          },
        },
      },
      Order: {
        type: "object",
        properties: {
          id: { type: "string", format: "uuid" },
          status: { type: "string", enum: ["PLACED", "ACCEPTED", "READY", "PICKED_UP", "DELIVERED", "CANCELLED"] },
          payment_status: { type: "string", enum: ["PENDING", "PAID", "FAILED", "REFUNDED"] },
          total: { type: "number" },
          rider_id: { type: "string", format: "uuid", nullable: true },
          eta_seconds: { type: "integer", nullable: true },
        },
      },
    },
  },
  paths: {
    "/api/auth/login": {
      post: {
        summary: "Login",
        requestBody: {
          required: true,
          content: { "application/json": { schema: { type: "object", properties: { email: { type: "string" }, password: { type: "string" } }, required: ["email", "password"] } } },
        },
        responses: { "200": { description: "token, role, id" } },
      },
    },
    "/api/auth/signup": {
      post: {
        summary: "Sign up (customer/restaurant/rider; admin cannot self-register)",
        requestBody: {
          required: true,
          content: { "application/json": { schema: { type: "object", properties: { email: { type: "string" }, password: { type: "string", minLength: 8 }, role: { type: "string", enum: ["customer", "restaurant", "rider"] }, name: { type: "string" }, lat: { type: "number" }, lng: { type: "number" }, capacity: { type: "integer" } }, required: ["email", "password", "name"] } } },
        },
        responses: { "201": { description: "{token, role, id}" }, "400": { description: "validation (incl. restaurant without lat/lng, or role=admin)" }, "409": { description: "email already registered" } },
      },
    },
    "/api/eval/actors": {
      post: {
        summary: "Create test actors (EVAL_ENABLED=true)",
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { riders: { type: "number" }, restaurants: { type: "number" }, customers: { type: "number" }, near: { type: "object" }, rider_capacity: { type: "number" } } } } } },
        responses: { "200": { description: "riders/restaurants/customers arrays with tokens" } },
      },
    },
    "/api/orders": {
      post: {
        summary: "Create order (customer, Idempotency-Key required)",
        security: [{ bearer: [] }],
        parameters: [{ in: "header", name: "Idempotency-Key", required: true, schema: { type: "string" } }],
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { restaurant_id: { type: "string", format: "uuid" }, items: { type: "array", items: { type: "object", properties: { name: { type: "string" }, price: { type: "number" }, qty: { type: "integer" } } } }, delivery: { type: "object", properties: { lat: { type: "number" }, lng: { type: "number" }, address: { type: "string" } } } }, required: ["restaurant_id", "items", "delivery"] } } } },
        responses: { "201": { description: "created" }, "200": { description: "idempotent replay" }, "400": { content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } } },
      },
      get: { summary: "List orders for customer", security: [{ bearer: [] }], responses: { "200": { description: "ok" } } },
    },
    "/api/orders/{id}": {
      get: {
        summary: "Get order",
        security: [{ bearer: [] }],
        parameters: [{ in: "path", name: "id", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "order" }, "403": { description: "forbidden" } },
      },
    },
    "/api/orders/{id}/status": {
      post: {
        summary: "Transition order status",
        security: [{ bearer: [] }],
        parameters: [{ in: "path", name: "id", required: true, schema: { type: "string", format: "uuid" } }],
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { status: { type: "string", enum: ["ACCEPTED", "READY", "PICKED_UP", "DELIVERED", "CANCELLED"] } }, required: ["status"] } } } },
        responses: { "200": { description: "ok" }, "409": { content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } } },
      },
    },
    "/api/orders/{id}/track": {
      get: {
        summary: "SSE stream order tracking",
        security: [{ bearer: [] }],
        parameters: [{ in: "path", name: "id", required: true, schema: { type: "string", format: "uuid" } }],
        description: "Returns text/event-stream. Events: snapshot, status, rider_assigned, location, eta. Auth via Bearer header or ?token=.",
        responses: { "200": { description: "SSE stream", content: { "text/event-stream": { schema: { type: "string" } } } } },
      },
    },
    "/api/riders/{id}/location": {
      post: {
        summary: "Report rider location (in-memory hot path)",
        security: [{ bearer: [] }],
        parameters: [{ in: "path", name: "id", required: true, schema: { type: "string", format: "uuid" } }],
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { lat: { type: "number" }, lng: { type: "number" }, ts: { type: "number" } }, required: ["lat", "lng"] } } } },
        responses: { "204": { description: "no content" } },
      },
    },
    "/api/riders/{id}/offers": {
      get: {
        summary: "List pending offers for a rider",
        security: [{ bearer: [] }],
        parameters: [{ in: "path", name: "id", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "{ offers: [{ offer_id, order_id }] }" } },
      },
    },
    "/api/riders/{id}/offers/{offerId}/accept": {
      post: {
        summary: "Accept an offer",
        security: [{ bearer: [] }],
        parameters: [
          { in: "path", name: "id", required: true, schema: { type: "string", format: "uuid" } },
          { in: "path", name: "offerId", required: true, schema: { type: "string", format: "uuid" } },
        ],
        responses: { "200": { description: "assigned" }, "409": { content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } } },
      },
    },
    "/api/payments/webhook": {
      post: {
        summary: "Payment webhook (HMAC signed)",
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { id: { type: "string" }, type: { type: "string" }, data: { type: "object" } } } } } },
        responses: { "200": { description: "paid or duplicate or ignored" }, "401": { description: "invalid signature" }, "400": { description: "stale/wrong amount" } },
      },
    },
    "/api/payments/mock/charge": {
      post: {
        summary: "Admin: trigger a mock payment charge (signed webhook)",
        security: [{ bearer: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  order_id: { type: "string", format: "uuid" },
                  amount: { type: "number" },
                },
                required: ["order_id", "amount"],
              },
              example: { order_id: "00000000-0000-0000-0000-000000000000", amount: 250 },
            },
          },
        },
        responses: { "200": { description: "{ paid: true, order_id }" }, "400": { description: "amount does not match order total" } },
      },
    },
    "/api/support/ask": {
      post: {
        summary: "Ask support (customer/admin)",
        security: [{ bearer: [] }],
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { question: { type: "string" }, order_id: { type: "string", format: "uuid" } }, required: ["question"] } } } },
        responses: { "200": { description: "{ answer, grounded_in, order_status, delay_reason }" } },
      },
    },
    "/api/admin/orders/{id}/delay": {
      get: { summary: "Get classified delay reason (admin)", security: [{ bearer: [] }], parameters: [{ in: "path", name: "id", required: true, schema: { type: "string", format: "uuid" } }], responses: { "200": { description: "{ order_id, delay_reason }" } } },
    },
  },
};

const router = Router();

router.get("/docs.json", (_req, res) => {
  res.json(spec);
});

router.use("/docs", swaggerUi.serve, swaggerUi.setup(spec));

export default router;