import { query } from "../../db";
import * as supportRepo from "./repo";
import { getRiderLocation } from "../riders/service";
import { computeETA } from "../tracking/service";
import { getOrderForTracking } from "../tracking/service";
import { DELAY_REASONS } from "./schemas";
import { AppError, ErrorCodes } from "../../common/errors";

export interface ToolCallResult {
  tool: string;
  order_id?: string;
  data: unknown;
}

interface ToolFn {
  name: string;
  description: string;
  inputSchema: Record<string, "string">;
  run: (args: any, ctx: { user: any; order_id?: string }) => Promise<unknown>;
}

export async function assertOrderAccess(orderId: string, user: any): Promise<boolean> {
  if (user.role === "admin") return true;
  const col = user.role === "customer" ? "customer_id" : user.role === "restaurant" ? "restaurant_id" : "rider_id";
  const res = await query(`SELECT 1 FROM orders WHERE id=$1 AND ${col}=$2`, [orderId, user.sub]);
  return res.rowCount !== null && (res.rowCount ?? 0) > 0;
}

const TOOLS: ToolFn[] = [
  {
    name: "get_order",
    description: "Get status, payment_status, total, and timestamps for an order.",
    inputSchema: { order_id: "string" },
    run: async (args, ctx) => {
      const orderId = args.order_id || ctx.order_id;
      if (!orderId) return { error: "order_id required" };
      if (!(await assertOrderAccess(orderId, ctx.user))) return { error: "forbidden" };
      const order = await supportRepo.getOrderSupport(orderId);
      if (!order) return { error: "not found" };
      return {
        status: order.status,
        payment_status: order.payment_status,
        total: Number(order.total),
        created_at: order.created_at,
        ready_at: order.ready_at,
        picked_up_at: order.picked_up_at,
        delivered_at: order.delivered_at,
      };
    },
  },
  {
    name: "get_order_timeline",
    description: "Get order_events timeline for an order.",
    inputSchema: { order_id: "string" },
    run: async (args, ctx) => {
      const orderId = args.order_id || ctx.order_id;
      if (!orderId) return { error: "order_id required" };
      if (!(await assertOrderAccess(orderId, ctx.user))) return { error: "forbidden" };
      return await supportRepo.getOrderTimeline(orderId);
    },
  },
  {
    name: "get_rider_location",
    description: "Get latest rider lat/lng and age for an order.",
    inputSchema: { order_id: "string" },
    run: async (args, ctx) => {
      const orderId = args.order_id || ctx.order_id;
      if (!orderId) return { error: "order_id required" };
      if (!(await assertOrderAccess(orderId, ctx.user))) return { error: "forbidden" };
      const order = await supportRepo.getOrderSupport(orderId);
      if (!order || !order.rider_id) return null;
      const loc = await getRiderLocation(order.rider_id);
      if (!loc) return null;
      return { lat: loc.lat, lng: loc.lng, age_seconds: Math.floor((Date.now() - loc.ts) / 1000) };
    },
  },
  {
    name: "get_eta",
    description: "Get eta_seconds and phase for an order.",
    inputSchema: { order_id: "string" },
    run: async (args, ctx) => {
      const orderId = args.order_id || ctx.order_id;
      if (!orderId) return { error: "order_id required" };
      if (!(await assertOrderAccess(orderId, ctx.user))) return { error: "forbidden" };
      const order = await getOrderForTracking(orderId);
      if (!order || !order.rider_id) return { eta_seconds: null, phase: null };
      const loc = await getRiderLocation(order.rider_id);
      if (!loc) return { eta_seconds: null, phase: null };
      const status = await supportRepo.getOrderSupport(orderId);
      let phase: "to_restaurant" | "to_customer" = "to_customer";
      if (status && status.status === "READY") phase = "to_restaurant";
      const eta = computeETA(phase, loc.lat, loc.lng, order.pickup_lat, order.pickup_lng, order.drop_lat, order.drop_lng);
      return { eta_seconds: eta.eta_seconds, phase: eta.phase };
    },
  },
  {
    name: "get_latest_order",
    description: "Get the most recent order for the caller.",
    inputSchema: {},
    run: async (_args, ctx) => {
      if (ctx.user.role === "admin") {
        const res = await query(`SELECT id FROM orders ORDER BY created_at DESC LIMIT 1`);
        return res.rows[0] ?? null;
      }
      const col = ctx.user.role === "customer" ? "customer_id" : ctx.user.role === "restaurant" ? "restaurant_id" : "rider_id";
      const res = await query(`SELECT id FROM orders WHERE ${col}=$1 ORDER BY created_at DESC LIMIT 1`, [ctx.user.sub]);
      return res.rows[0] ?? null;
    },
  },
  {
    name: "get_delay_reason",
    description: "Get classified delay reason for an order.",
    inputSchema: { order_id: "string" },
    run: async (args, ctx) => {
      const orderId = args.order_id || ctx.order_id;
      if (!orderId) return { error: "order_id required" };
      if (!(await assertOrderAccess(orderId, ctx.user))) return { error: "forbidden" };
      const reason = await supportRepo.classifyDelay(orderId);
      return { delay_reason: reason, allowed_reasons: DELAY_REASONS };
    },
  },
];

export async function classifyDelay(orderId: string) {
  return supportRepo.classifyDelay(orderId);
}

async function runTool(name: string, args: any, ctx: { user: any; order_id?: string }): Promise<ToolCallResult> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { tool: name, data: { error: "unknown tool" } };
  const data = await tool.run(args, ctx);
  return { tool: name, order_id: args.order_id ?? ctx.order_id, data };
}

export async function askSupport(user: any, input: { question: string; order_id?: string }): Promise<{ answer: string; grounded_in: any[]; order_status?: string; delay_reason?: string }> {
  const grounded_in: ToolCallResult[] = [];
  let resolvedOrderId = input.order_id;

  if (!resolvedOrderId) {
    const latest = await runTool("get_latest_order", {}, { user, order_id: undefined });
    grounded_in.push(latest);
    const id = (latest.data as any)?.id;
    if (id) resolvedOrderId = id;
  }

  const orderRes = resolvedOrderId
    ? await runTool("get_order", { order_id: resolvedOrderId }, { user, order_id: resolvedOrderId })
    : null;
  if (orderRes) grounded_in.push(orderRes);

  const delayRes = resolvedOrderId
    ? await runTool("get_delay_reason", { order_id: resolvedOrderId }, { user, order_id: resolvedOrderId })
    : null;
  if (delayRes) grounded_in.push(delayRes);

  const orderData = orderRes?.data;
  const order_status = (orderData as any)?.status ?? null;

  let answer: string;
  if (!process.env.ANTHROPIC_API_KEY) {
    answer = buildFallbackAnswer(orderData, delayRes?.data, order_status);
  } else {
    try {
      answer = await askAnthropic(input.question, orderData, delayRes?.data, order_status);
    } catch {
      answer = buildFallbackAnswer(orderData, delayRes?.data, order_status);
    }
  }

  return {
    answer,
    grounded_in: grounded_in.map((g) => ({ tool: g.tool, order_id: g.order_id })),
    order_status: order_status ?? undefined,
    delay_reason: (delayRes?.data as any)?.delay_reason,
  };
}

function buildFallbackAnswer(orderData: unknown, delayData: unknown, orderStatus: string | null): string {
  const o = orderData as any;
  if (!o || o.error) {
    return "I don't have that information available. Could you provide an order ID?";
  }
  if (!orderStatus) {
    return "I don't have that order's status available.";
  }
  const parts: string[] = [`Order status is ${orderStatus}.`];
  if (o.payment_status) parts.push(`Payment status is ${o.payment_status}.`);
  if (o.total !== undefined) parts.push(`The total is ${o.total}.`);
  const d = (delayData as any)?.delay_reason;
  if (d) parts.push(`Delay reason: ${d}.`);
  return parts.join(" ");
}

async function askAnthropic(question: string, orderData: unknown, delayData: unknown, orderStatus: string | null): Promise<string> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY as string,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-3-5-sonnet-latest",
      max_tokens: 500,
      messages: [
        {
          role: "user",
          content:
            "You are a support assistant. Use only tool results. If data is missing, say you don't have it. Never guess.\n\nQuestion: " +
            question +
            "\n\nOrder data: " +
            JSON.stringify(orderData) +
            "\nDelay data: " +
            JSON.stringify(delayData),
        },
      ],
    }),
  });
  if (!res.ok) throw new Error("Anthropic API error");
  const json: any = await res.json();
  const text = json.content?.find((c: any) => c.type === "text")?.text ?? "";
  return text || buildFallbackAnswer(orderData, delayData, orderStatus);
}
