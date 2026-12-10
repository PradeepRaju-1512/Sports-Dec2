import crypto from "crypto";
import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { eq, and, sql } from "drizzle-orm";
import { db } from "../db/index.ts";
import { users, userRoles, playerProfiles } from "../db/schema.ts";
import { parseEnvInt } from "../lib/security.ts";

export interface ScopedRole {
  id: number;
  roleCode: string;
  clubId: number | null;
  batchScope: string | null;
  tournamentId: number | null;
  auctionId: number | null;
  matchId: number | null;
}

export interface SessionActor {
  id: number;
  email: string;
  name: string;
  college: string;
  rollNumber: string | null;
  batch: string;
  programType: string;
  currentSemester: number;
  isGraduated: boolean;
  gender: string;
  hostel: string | null;
  avatarUrl: string | null;
  qrCodeToken: string;
  accountType: string;
  onboardingComplete: boolean;
  sessionVersion: number;
  playerProfileId: number | null;
  roles: ScopedRole[];
}

declare global {
  namespace Express {
    interface Request {
      actor: SessionActor | null;
    }
  }
}

export const SESSION_COOKIE_NAME = "iiitt_session";
export const OAUTH_STATE_COOKIE_NAME = "iiitt_oauth_state";

// Ephemeral secret used strictly in non-production when SESSION_SECRET is unset
const EPHEMERAL_DEV_SECRET = crypto.randomBytes(32).toString("hex");

// Short-TTL in-memory actor cache to prevent 3 DB queries per /api/* request under 1,200+ concurrent users
const ACTOR_CACHE_TTL_MS = parseEnvInt(process.env.ACTOR_CACHE_TTL_MS, 15_000);
const MAX_ACTOR_CACHE_ENTRIES = 5_000;
const actorCache = new Map<number, { expiresAtMs: number; actor: SessionActor | null }>();

export function invalidateActorCache(userId?: number): void {
  if (typeof userId === "number") {
    actorCache.delete(userId);
    return;
  }
  actorCache.clear();
}

export function getActorCacheSize(): number {
  return actorCache.size;
}

export async function revokeUserSessions(userId: number): Promise<void> {
  await db
    .update(users)
    .set({ sessionVersion: sql`${users.sessionVersion} + 1` })
    .where(eq(users.id, userId));
  invalidateActorCache(userId);
}

export function isDemoSwitcherEnabled(): boolean {
  return (
    process.env.ENABLE_DEMO_SWITCHER === "true" &&
    process.env.NODE_ENV !== "production"
  );
}

export function isTestLoginEnabled(): boolean {
  return (
    process.env.ALLOW_TEST_LOGIN === "true" &&
    process.env.NODE_ENV === "development"
  );
}

export function isGoogleOAuthConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID?.trim() &&
      process.env.GOOGLE_CLIENT_SECRET?.trim()
  );
}

function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 32) return configured;
  if (process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET is missing or weak in production.");
  }
  return configured || EPHEMERAL_DEV_SECRET;
}

export function signSessionToken(userId: number, sessionVersion: number): string {
  return jwt.sign({ uid: userId, sv: sessionVersion }, getSessionSecret(), { expiresIn: "7d" });
}

export function setSessionCookie(res: Response, userId: number, sessionVersion: number) {
  const token = signSessionToken(userId, sessionVersion);
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: "/",
  });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
}

export function setOAuthStateCookie(res: Response, state: string) {
  res.cookie(OAUTH_STATE_COOKIE_NAME, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 10 * 60 * 1000,
    path: "/api/auth/google",
  });
}

export function clearOAuthStateCookie(res: Response) {
  res.clearCookie(OAUTH_STATE_COOKIE_NAME, { path: "/api/auth/google" });
}

export async function loadActorById(
  userId: number,
  options?: { bypassCache?: boolean }
): Promise<SessionActor | null> {
  const now = Date.now();
  if (!options?.bypassCache) {
    const cached = actorCache.get(userId);
    if (cached && now < cached.expiresAtMs) {
      return cached.actor;
    }
  }

  // Run all 3 lookups concurrently instead of 3 sequential DB round-trips
  const [userRows, activeRoles, profileRows] = await Promise.all([
    db.select().from(users).where(eq(users.id, userId)).limit(1),
    db
      .select({
        id: userRoles.id,
        roleCode: userRoles.roleCode,
        clubId: userRoles.clubId,
        batchScope: userRoles.batchScope,
        tournamentId: userRoles.tournamentId,
        auctionId: userRoles.auctionId,
        matchId: userRoles.matchId,
      })
      .from(userRoles)
      .where(and(eq(userRoles.userId, userId), eq(userRoles.active, true))),
    db
      .select({ id: playerProfiles.id })
      .from(playerProfiles)
      .where(eq(playerProfiles.userId, userId))
      .limit(1),
  ]);

  const u = userRows[0];
  const actor: SessionActor | null = u
    ? {
        id: u.id,
        email: u.email,
        name: u.name,
        college: u.college ?? "IIITT",
        rollNumber: u.rollNumber,
        batch: u.batch,
        programType: u.programType ?? "BTECH",
        currentSemester: u.currentSemester ?? 1,
        isGraduated: Boolean(u.isGraduated),
        gender: u.gender ?? "BOYS",
        hostel: u.hostel,
        avatarUrl: u.avatarUrl,
        qrCodeToken: u.qrCodeToken,
        accountType: u.accountType,
        onboardingComplete: u.onboardingComplete,
        sessionVersion: u.sessionVersion ?? 1,
        playerProfileId: profileRows[0]?.id ?? null,
        roles: u.isGraduated ? [] : activeRoles,
      }
    : null;

  if (actorCache.size >= MAX_ACTOR_CACHE_ENTRIES) {
    for (const [key, entry] of actorCache.entries()) {
      if (entry.expiresAtMs <= now) actorCache.delete(key);
    }
    if (actorCache.size >= MAX_ACTOR_CACHE_ENTRIES) {
      const oldestKey = actorCache.keys().next().value;
      if (oldestKey !== undefined) actorCache.delete(oldestKey);
    }
  }

  actorCache.set(userId, {
    expiresAtMs: now + ACTOR_CACHE_TTL_MS,
    actor,
  });

  return actor;
}

export async function findOrProvisionGoogleUser(input: {
  email: string;
  name: string;
  avatarUrl?: string | null;
}): Promise<SessionActor | null> {
  const email = input.email.trim().toLowerCase();
  const isIIITT = email.endsWith("@iiitt.ac.in");

  let [existing] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (!existing && !isIIITT) {
    return null;
  }

  if (!existing) {
    const localPart = email.split("@")[0];
    const inferredRoll = /^\d{6,}$/.test(localPart) ? localPart : null;
    const qrToken = `IIITT-QR-${inferredRoll ?? crypto.randomBytes(4).toString("hex").toUpperCase()}`;

    existing = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({
          email,
          name: input.name.trim() || localPart,
          rollNumber: inferredRoll,
          batch: "1ST",
          avatarUrl: input.avatarUrl ?? null,
          qrCodeToken: qrToken,
          accountType: "STUDENT",
          onboardingComplete: false,
        })
        .returning();

      await tx.insert(userRoles).values({
        userId: created.id,
        roleCode: "STUDENT",
        grantedBy: created.id,
      });

      if (inferredRoll) {
        const [unclaimed] = await tx
          .select()
          .from(playerProfiles)
          .where(eq(playerProfiles.rollNumber, inferredRoll))
          .limit(1);
        if (unclaimed && !unclaimed.userId) {
          await tx
            .update(playerProfiles)
            .set({ userId: created.id, isClaimed: true })
            .where(eq(playerProfiles.id, unclaimed.id));
          return created;
        }
      }

      await tx.insert(playerProfiles).values({
        userId: created.id,
        displayName: created.name,
        batch: created.batch,
        rollNumber: inferredRoll,
        avatarUrl: created.avatarUrl,
        visibility: "PUBLIC",
        isClaimed: true,
      });

      return created;
    });
  }

  invalidateActorCache(existing.id);
  return loadActorById(existing.id, { bypassCache: true });
}

export async function attachSession(req: Request, _res: Response, next: NextFunction) {
  req.actor = null;
  try {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    if (!token || typeof token !== "string") {
      return next();
    }
    const decoded = jwt.verify(token, getSessionSecret()) as { uid?: number; sv?: number };
    if (decoded && typeof decoded.uid === "number") {
      const actor = await loadActorById(decoded.uid);
      if (actor && decoded.sv === actor.sessionVersion) {
        req.actor = actor;
      }
    }
  } catch {
    req.actor = null;
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.actor) {
    res.status(401).json({ error: "Authentication required. Please sign in with your @iiitt.ac.in account." });
    return;
  }
  if (req.actor.isGraduated) {
    res.status(403).json({
      error: "Your student account has graduated. You now have read-only public guest access.",
    });
    return;
  }
  next();
}