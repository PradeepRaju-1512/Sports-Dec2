import crypto from "crypto";
import type { NextFunction, Request, Response, Router } from "express";
import { and, eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import { idempotencyKeys } from "../db/schema.ts";

type AsyncMiddleware = (req: Request, res: Response, next: NextFunction) => unknown;

export function asyncHandler(fn: AsyncMiddleware): AsyncMiddleware {
  return (req, res, next) => {
    try {
      const maybePromise = fn(req, res, next);
      if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === "function") {
        (maybePromise as Promise<unknown>).catch(next);
      }
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Wraps route handlers on an Express 4 Router so rejected promises from async handlers
 * are always forwarded to the centralized error middleware.
 */
export function wrapAsyncRouter(router: Router): Router {
  const methods = ["get", "post", "put", "patch", "delete"] as const;
  for (const method of methods) {
    const orig = router[method].bind(router) as (...args: unknown[]) => Router;
    (router as unknown as Record<string, (...args: unknown[]) => Router>)[method] = (
      path: unknown,
      ...handlers: unknown[]
    ) => {
      const wrapped = handlers.map((h) =>
        typeof h === "function" && h.length < 4 ? asyncHandler(h as AsyncMiddleware) : h
      );
      return orig(path, ...wrapped);
    };
  }
  return router;
}

export function parsePositiveIntId(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function extractIdempotencyKey(req: Request): string | null {
  const headerKey = req.header("X-Idempotency-Key");
  const bodyKey =
    req.body && typeof req.body === "object"
      ? (req.body as { idempotencyKey?: unknown }).idempotencyKey
      : undefined;
  const raw = typeof headerKey === "string" && headerKey.trim()
    ? headerKey.trim()
    : typeof bodyKey === "string" && bodyKey.trim()
    ? bodyKey.trim()
    : null;
  if (!raw || raw.length < 4 || raw.length > 120) return null;
  return raw;
}

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export class IdempotencyConflictError extends Error {
  status = 409;
  constructor(message = "Idempotency key conflict") {
    super(message);
    this.name = "IdempotencyConflictError";
  }
}

function canonicalizePayload(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizePayload);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[k];
      if (v !== undefined) {
        out[k] = canonicalizePayload(v);
      }
    }
    return out;
  }
  return value;
}

export function computeRequestPayloadHash(payload: unknown): string {
  const serialized = JSON.stringify(canonicalizePayload(payload ?? null));
  return crypto.createHash("sha256").update(serialized).digest("hex");
}

export async function findIdempotencyRecord(
  tx: DbTx,
  scope: string,
  key: string,
  actorUserId?: number | null,
  requestHash?: string
): Promise<{ statusCode: number; responseJson: Record<string, unknown> } | null> {
  const normalizedActorId = actorUserId ?? 0;
  const rows = await tx
    .select({
      actorUserId: idempotencyKeys.actorUserId,
      requestHash: idempotencyKeys.requestHash,
      statusCode: idempotencyKeys.statusCode,
      responseJson: idempotencyKeys.responseJson,
    })
    .from(idempotencyKeys)
    .where(and(eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key)));

  if (rows.length === 0) return null;

  const matchingActor = rows.find((r) => r.actorUserId === normalizedActorId);
  if (!matchingActor) {
    throw new IdempotencyConflictError("Idempotency key conflict");
  }
  if (requestHash !== undefined && matchingActor.requestHash !== requestHash) {
    throw new IdempotencyConflictError("Idempotency key conflict");
  }
  return {
    statusCode: matchingActor.statusCode,
    responseJson: matchingActor.responseJson,
  };
}

export async function saveIdempotencyRecord(
  tx: DbTx,
  input: {
    scope: string;
    key: string;
    actorUserId: number | null;
    requestHash: string;
    statusCode: number;
    responseJson: Record<string, unknown>;
  }
): Promise<void> {
  const normalizedActorId = input.actorUserId ?? 0;
  const [existing] = await tx
    .select({
      actorUserId: idempotencyKeys.actorUserId,
      requestHash: idempotencyKeys.requestHash,
    })
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.scope, input.scope),
        eq(idempotencyKeys.actorUserId, normalizedActorId),
        eq(idempotencyKeys.key, input.key)
      )
    )
    .limit(1);

  if (existing) {
    if (existing.requestHash !== input.requestHash) {
      throw new IdempotencyConflictError("Idempotency key conflict");
    }
    return;
  }

  await tx
    .insert(idempotencyKeys)
    .values({
      scope: input.scope,
      key: input.key,
      actorUserId: normalizedActorId,
      requestHash: input.requestHash,
      statusCode: input.statusCode,
      responseJson: input.responseJson,
    })
    .onConflictDoNothing();
}
