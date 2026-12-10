import type { Request, Response, NextFunction } from "express";
import type { CorsOptionsDelegate } from "cors";

const WEAK_SECRET_PATTERNS = [
  "change-me",
  "changeme",
  "replace_with",
  "secret",
  "default",
  "example",
  "password",
  "iiitt",
  "placeholder",
  "12345678",
];

export function isWeakSessionSecret(secret: string | undefined): boolean {
  const trimmed = (secret || "").trim();
  if (trimmed.length < 32) return true;
  const lower = trimmed.toLowerCase();
  if (WEAK_SECRET_PATTERNS.some((p) => lower.includes(p))) return true;
  if (new Set(trimmed.split("")).size < 10) return true;
  return false;
}

export function validateProductionSessionSecret(): void {
  if (process.env.NODE_ENV !== "production") return;
  const configured = process.env.SESSION_SECRET?.trim();
  if (isWeakSessionSecret(configured)) {
    console.error(
      "FATAL: SESSION_SECRET must be set to a strong, high-entropy value of at least 32 characters in production."
    );
    process.exit(1);
  }
}

export function validateProductionDemoConfig(): void {
  if (process.env.NODE_ENV !== "production") return;
  if (process.env.ENABLE_DEMO_SWITCHER === "true") {
    console.error(
      "FATAL: ENABLE_DEMO_SWITCHER must not be enabled in production."
    );
    process.exit(1);
  }
}

export function validateProductionDeployConfig(): void {
  const nodeEnv = process.env.NODE_ENV?.trim() ?? "";
  const databaseUrl = (process.env.DATABASE_URL ?? "").trim();
  const isLocalDb =
    !databaseUrl ||
    databaseUrl.includes("localhost") ||
    databaseUrl.includes("127.0.0.1") ||
    databaseUrl.includes("::1");
  const corsOrigin = (process.env.CORS_ORIGIN || process.env.ALLOWED_ORIGIN || "").trim();

  if (!nodeEnv && (!isLocalDb || Boolean(corsOrigin))) {
    console.error(
      "FATAL: NODE_ENV must be explicitly set when DATABASE_URL is non-localhost or CORS_ORIGIN is configured."
    );
    process.exit(1);
  }

  if (nodeEnv !== "production") return;
  if (!corsOrigin) {
    console.error(
      "FATAL: CORS_ORIGIN must be explicitly set in production."
    );
    process.exit(1);
  }
  const hasGoogleClient = Boolean(
    process.env.GOOGLE_CLIENT_ID?.trim() || process.env.GOOGLE_CLIENT_SECRET?.trim()
  );
  if (hasGoogleClient && !process.env.GOOGLE_REDIRECT_URI?.trim()) {
    console.error(
      "FATAL: GOOGLE_REDIRECT_URI must be explicitly set when Google OAuth is configured in production."
    );
    process.exit(1);
  }
}

export function parseEnvInt(raw: string | undefined, fallback: number, min = 1): number {
  if (raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < min) {
    return fallback;
  }
  return parsed;
}

export function parseTrustProxySetting(): boolean | number | string {
  const raw = process.env.TRUST_PROXY?.trim();
  if (!raw) {
    return process.env.NODE_ENV === "production" ? 1 : false;
  }
  if (raw === "false" || raw === "0") return false;
  if (raw === "true") return true;
  const asNum = Number(raw);
  if (Number.isInteger(asNum) && asNum >= 0) return asNum;
  return raw;
}

/**
 * Builds Helmet CSP imgSrc directives for production.
 * Allows self, data/blob previews, HTTPS images (S3/R2/Supabase uploads, Google avatars,
 * legacy archive links), plus any configured S3_PUBLIC_URL / S3_ENDPOINT origin.
 */
export function buildImgSrcDirectives(): string[] {
  const sources = new Set<string>(["'self'", "data:", "blob:", "https:"]);
  for (const rawUrl of [process.env.S3_PUBLIC_URL, process.env.S3_ENDPOINT]) {
    const trimmed = rawUrl?.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      sources.add(parsed.origin);
    } catch {
      // ignore malformed URL
    }
  }
  return Array.from(sources);
}

/**
 * Explicit CORS policy — zero wildcard domains.
 * Allows same-origin requests, explicit CORS_ORIGIN entries, and localhost in non-production.
 */
export function buildCorsOptions(): CorsOptionsDelegate<Request> {
  const explicitOrigins = new Set(
    (process.env.CORS_ORIGIN || process.env.ALLOWED_ORIGIN || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );
  const isProd = process.env.NODE_ENV === "production";
  const trustProxyEnabled = Boolean(parseTrustProxySetting());

  return (req, callback) => {
    const origin = req.headers.origin;
    const baseOpts = {
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: [
        "Content-Type",
        "Authorization",
        "X-Idempotency-Key",
        "X-Requested-With",
      ],
    };

    if (!origin) {
      callback(null, { ...baseOpts, origin: true });
      return;
    }

    if (explicitOrigins.has(origin)) {
      callback(null, { ...baseOpts, origin: true });
      return;
    }

    try {
      const parsed = new URL(origin);
      const rawHost =
        (trustProxyEnabled ? req.headers["x-forwarded-host"] : undefined) || req.headers.host || "";
      const reqHost = String(rawHost)
        .split(",")[0]
        .trim()
        .toLowerCase();

      if (reqHost && parsed.host.toLowerCase() === reqHost) {
        callback(null, { ...baseOpts, origin: true });
        return;
      }

      if (!isProd && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) {
        callback(null, { ...baseOpts, origin: true });
        return;
      }
    } catch {
      // ignore invalid URL
    }

    callback(null, { ...baseOpts, origin: false });
  };
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const MAX_RATE_BUCKETS = 20_000;

const HIGH_BURST_ROLES = new Set([
  "SPORTS_SECRETARY",
  "FACULTY_ADVISOR",
  "AUCTION_OPERATOR",
  "MATCH_SCORER",
]);

/**
 * Campus-NAT-safe rate limiter:
 * Keys authenticated users by `uid:<id>` so 1,200 students behind campus NAT don't share one IP bucket,
 * caps map size against memory exhaustion, and supports optional `skip` predicates and privileged bursts.
 */
export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  privilegedMaxRequests?: number;
  exemptPrivileged?: boolean;
  keyPrefix: string;
  skip?: (req: Request) => boolean;
}) {
  const buckets = new Map<string, RateBucket>();

  const pruneExpired = (now: number) => {
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  };

  const cleanupTimer = setInterval(() => {
    pruneExpired(Date.now());
  }, Math.max(options.windowMs, 30_000));
  cleanupTimer.unref();

  return (req: Request, res: Response, next: NextFunction) => {
    if (options.skip?.(req)) {
      next();
      return;
    }

    const actor = req.actor;
    const isPrivileged = Boolean(
      actor && actor.roles.some((r) => HIGH_BURST_ROLES.has(r.roleCode))
    );

    if (isPrivileged && options.exemptPrivileged) {
      next();
      return;
    }

    const limit =
      isPrivileged && options.privilegedMaxRequests
        ? options.privilegedMaxRequests
        : options.maxRequests;

    const identityKey = actor
      ? `uid:${actor.id}`
      : `ip:${req.ip || req.socket.remoteAddress || "unknown"}`;

    const key = `${options.keyPrefix}:${identityKey}`;
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      if (!bucket && buckets.size >= MAX_RATE_BUCKETS) {
        pruneExpired(now);
        if (buckets.size >= MAX_RATE_BUCKETS) {
          const oldestKey = buckets.keys().next().value;
          if (oldestKey !== undefined) {
            buckets.delete(oldestKey);
          }
        }
      }
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;

    res.setHeader("X-RateLimit-Limit", String(limit));
    res.setHeader("X-RateLimit-Remaining", String(Math.max(0, limit - bucket.count)));

    if (bucket.count > limit) {
      res.status(429).json({
        error: "Too many requests. Please wait a moment and try again.",
      });
      return;
    }
    next();
  };
}

/**
 * Shared upload rate limiter used across both general uploads (/api/upload)
 * and auction portrait uploads (/api/auction/upload-photo).
 */
export const uploadLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 25,
  privilegedMaxRequests: 100,
  keyPrefix: "upload",
});

/**
 * Validate raster image or PDF buffer using magic bytes (blocks SVG/HTML masquerading).
 */
export function detectImageMimeFromBuffer(
  buf: Buffer
): "image/jpeg" | "image/png" | "image/webp" | "image/gif" | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return "image/gif";
  }
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export function detectAllowedUploadMime(
  buf: Buffer
): "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "application/pdf" | null {
  const img = detectImageMimeFromBuffer(buf);
  if (img) return img;
  if (buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-") {
    return "application/pdf";
  }
  return null;
}