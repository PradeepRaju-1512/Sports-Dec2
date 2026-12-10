import crypto from "crypto";
import type { Request, Response } from "express";
import { parseEnvInt } from "./security.ts";

export type SseEventType =
  | "CONNECTED"
  | "HEARTBEAT"
  | "MATCH_EVENT"
  | "MATCH_STATUS"
  | "MATCH_CLOCK"
  | "MATCH_LINEUP"
  | "NAV_UPDATED"
  | "NOTICE_UPDATED"
  | "CLUB_ACTIVITY"
  | "NOTIFICATION"
  | "AUCTION_STAGE"
  | "AUCTION_BID"
  | "AUCTION_OUTCOME"
  | "AUCTION_UPDATED"
  | "AUCTION_PROJECTOR";

interface SseClient {
  id: number;
  res: Response;
  userId: number | null;
  anonClientId: string | null;
  ip: string;
  cleanup: () => void;
}

const SSE_CLIENT_COOKIE_NAME = "iiitt_sse_cid";
const MAX_SSE_PER_USER = parseEnvInt(process.env.MAX_SSE_PER_USER, 4);
const MAX_SSE_PER_ANON_CLIENT = parseEnvInt(process.env.MAX_SSE_PER_ANON_CLIENT, 4);
const MAX_SSE_PER_IP = parseEnvInt(process.env.MAX_SSE_PER_IP, 2000);
const MAX_TOTAL_SSE_CLIENTS = parseEnvInt(process.env.MAX_TOTAL_SSE_CLIENTS, 2500);

const clients = new Set<SseClient>();
let nextClientId = 1;

function readOrCreateAnonClientId(req: Request, res: Response): string {
  const raw = req.cookies?.[SSE_CLIENT_COOKIE_NAME];
  if (typeof raw === "string" && /^[a-zA-Z0-9-]{8,64}$/.test(raw)) {
    return raw;
  }
  const fresh = crypto.randomUUID();
  res.cookie(SSE_CLIENT_COOKIE_NAME, fresh, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 24 * 60 * 60 * 1000,
    path: "/api",
  });
  return fresh;
}

export function getSseStats(): {
  total: number;
  authenticated: number;
  anonymous: number;
} {
  let authenticated = 0;
  for (const client of clients) {
    if (client.userId !== null) authenticated += 1;
  }
  return {
    total: clients.size,
    authenticated,
    anonymous: clients.size - authenticated,
  };
}

export function registerSseStream(req: Request, res: Response, userId: number | null) {
  const ip = req.ip || req.socket?.remoteAddress || "unknown";

  if (clients.size >= MAX_TOTAL_SSE_CLIENTS) {
    res.setHeader("Retry-After", "15");
    res.status(503).json({ error: "Live stream at capacity. Retrying shortly." });
    return;
  }

  let anonClientId: string | null = null;

  if (userId !== null) {
    const userClients = Array.from(clients).filter((c) => c.userId === userId);
    while (userClients.length >= MAX_SSE_PER_USER) {
      const oldest = userClients.shift();
      if (oldest) {
        oldest.cleanup();
        try {
          oldest.res.end();
        } catch {
          // ignore
        }
      }
    }
  } else {
    anonClientId = readOrCreateAnonClientId(req, res);

    const browserClients = Array.from(clients).filter(
      (c) => c.userId === null && c.anonClientId === anonClientId
    );
    while (browserClients.length >= MAX_SSE_PER_ANON_CLIENT) {
      const oldest = browserClients.shift();
      if (oldest) {
        oldest.cleanup();
        try {
          oldest.res.end();
        } catch {
          // ignore
        }
      }
    }

    let anonIpCount = 0;
    for (const c of clients) {
      if (c.userId === null && c.ip === ip) anonIpCount += 1;
    }
    if (anonIpCount >= MAX_SSE_PER_IP) {
      res.setHeader("Retry-After", "15");
      res.status(503).json({ error: "Too many concurrent guest streams from this network." });
      return;
    }
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  req.socket?.setKeepAlive?.(true);
  req.socket?.setNoDelay?.(true);
  res.flushHeaders?.();

  const heartbeat = setInterval(() => {
    try {
      res.write(`event: HEARTBEAT\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
    } catch {
      cleanup();
    }
  }, 25000);

  const client: SseClient = {
    id: nextClientId++,
    res,
    userId,
    anonClientId,
    ip,
    cleanup: () => {},
  };

  const cleanup = () => {
    clearInterval(heartbeat);
    clients.delete(client);
  };
  client.cleanup = cleanup;
  clients.add(client);

  req.on("close", cleanup);
  res.on("close", cleanup);
  req.on("error", cleanup);

  try {
    res.write(`event: CONNECTED\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
  } catch {
    cleanup();
  }
}

export function broadcastSse(
  eventType: SseEventType,
  payload: Record<string, unknown>,
  targetUserIds?: number[]
) {
  const data = `event: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of clients) {
    if (targetUserIds && (client.userId === null || !targetUserIds.includes(client.userId))) {
      continue;
    }
    try {
      client.res.write(data);
    } catch {
      client.cleanup();
    }
  }
}

export function closeAllSseStreams() {
  for (const client of clients) {
    client.cleanup();
    try {
      client.res.end();
    } catch {
      // ignore stream close errors on shutdown
    }
  }
  clients.clear();
}