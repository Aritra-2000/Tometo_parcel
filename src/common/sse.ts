import { ServerResponse } from "http";

export type SSEClient = {
  res: ServerResponse;
};

const clientsByOrder = new Map<string, Set<SSEClient>>();

function getClients(orderId: string): Set<SSEClient> {
  let set = clientsByOrder.get(orderId);
  if (!set) {
    set = new Set();
    clientsByOrder.set(orderId, set);
  }
  return set;
}

export function addSSEClient(orderId: string, client: SSEClient) {
  getClients(orderId).add(client);
}

export function removeSSEClient(orderId: string, client: SSEClient) {
  const set = clientsByOrder.get(orderId);
  if (!set) return;
  set.delete(client);
  if (set.size === 0) {
    clientsByOrder.delete(orderId);
  }
}

export function broadcastToOrder(orderId: string, event: string, data: unknown) {
  const set = clientsByOrder.get(orderId);
  if (!set || set.size === 0) return;

  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of set) {
    try {
      client.res.write(payload);
    } catch {
      // client gone
    }
  }
}

export function heartbeatClient(client: SSEClient) {
  try {
    client.res.write(": ping\n\n");
  } catch {
    // ignore
  }
}
