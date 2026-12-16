import type { Request, Response } from 'express';

interface SseClient {
  id: string;
  branchId: string;
  res: Response;
}

const clients = new Map<string, SseClient>();

export type RmsEventScope =
  | 'orders'
  | 'floor'
  | 'kitchen'
  | 'pos'
  | 'menu'
  | 'inventory'
  | 'system';

export function subscribeBranchEvents(branchId: string, req: Request, res: Response): void {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const clientId = `${branchId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  clients.set(clientId, { id: clientId, branchId, res });

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);

  const keepAlive = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch {
      clearInterval(keepAlive);
      clients.delete(clientId);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAlive);
    clients.delete(clientId);
  });
}

export function broadcastBranchEvent(branchId: string, scope: RmsEventScope): void {
  const frame = `event: rms_update\ndata: ${JSON.stringify({ scope, ts: Date.now() })}\n\n`;
  for (const [id, client] of clients.entries()) {
    if (client.branchId !== branchId) continue;
    try {
      client.res.write(frame);
    } catch {
      clients.delete(id);
    }
  }
}
