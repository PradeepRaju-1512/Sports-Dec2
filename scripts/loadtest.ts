import http from "http";
import https from "https";
import crypto from "crypto";
import { performance } from "perf_hooks";

const BASE_URL = process.env.LOADTEST_URL ?? "http://127.0.0.1:3000";
const SSE_CLIENTS = Number(process.env.SSE_CLIENTS ?? 400);
const HTTP_CONCURRENCY = Number(process.env.HTTP_CONCURRENCY ?? 150);
const HTTP_REQUESTS = Number(process.env.HTTP_REQUESTS ?? 1200);
const HOLD_SSE_MS = Number(process.env.HOLD_SSE_MS ?? 5000);
const LOADTEST_COOKIE = process.env.LOADTEST_COOKIE?.trim() ?? "";
const LOADTEST_AUTH_USERS = (process.env.LOADTEST_AUTH_USERS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const parsedBase = new URL(BASE_URL);
const isHttps = parsedBase.protocol === "https:";
const transport = isHttps ? https : http;

// Keep-alive agent for HTTP burst testing
const httpAgent = isHttps
  ? new https.Agent({ keepAlive: true, maxSockets: HTTP_CONCURRENCY })
  : new http.Agent({ keepAlive: true, maxSockets: HTTP_CONCURRENCY });

const ENDPOINTS = [
  "/api/auth/me",
  "/api/bootstrap",
  "/api/clubs",
  "/api/matches",
  "/api/tournaments/current",
  "/api/auction/live-state",
];

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[idx] * 10) / 10;
}

function openSseClient(clientIndex: number): Promise<{
  connected: boolean;
  status: number;
  close: () => void;
  wasDropped: () => boolean;
}> {
  return new Promise((resolve) => {
    const anonCookie = `iiitt_sse_cid=loadtest-${clientIndex}-${crypto.randomBytes(4).toString("hex")}`;
    let settled = false;
    let dropped = false;

    const req = transport.request(
      {
        hostname: parsedBase.hostname,
        port: parsedBase.port || (isHttps ? 443 : 80),
        path: "/api/stream",
        method: "GET",
        headers: {
          Accept: "text/event-stream",
          Cookie: anonCookie,
        },
        agent: false, // Dedicated socket per SSE stream
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status !== 200) {
          res.resume();
          if (!settled) {
            settled = true;
            resolve({ connected: false, status, close: () => req.destroy(), wasDropped: () => true });
          }
          return;
        }

        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          if (!settled && chunk.includes("event: CONNECTED")) {
            settled = true;
            resolve({
              connected: true,
              status,
              close: () => {
                req.destroy();
                res.destroy();
              },
              wasDropped: () => dropped,
            });
          }
        });

        res.on("end", () => {
          dropped = true;
        });
        res.on("error", () => {
          dropped = true;
        });
      }
    );

    req.setTimeout(10_000, () => {
      req.destroy();
      if (!settled) {
        settled = true;
        resolve({ connected: false, status: 408, close: () => {}, wasDropped: () => true });
      }
    });

    req.on("error", () => {
      dropped = true;
      if (!settled) {
        settled = true;
        resolve({ connected: false, status: 0, close: () => {}, wasDropped: () => true });
      }
    });

    req.end();
  });
}

function runSingleGet(path: string, cookieHeader?: string): Promise<{ status: number; ms: number }> {
  return new Promise((resolve) => {
    const start = performance.now();
    const req = transport.request(
      {
        hostname: parsedBase.hostname,
        port: parsedBase.port || (isHttps ? 443 : 80),
        path,
        method: "GET",
        headers: cookieHeader ? { Cookie: cookieHeader } : undefined,
        agent: httpAgent,
      },
      (res) => {
        res.resume();
        res.on("end", () => {
          resolve({ status: res.statusCode ?? 0, ms: performance.now() - start });
        });
      }
    );
    req.setTimeout(15_000, () => {
      req.destroy();
      resolve({ status: 408, ms: performance.now() - start });
    });
    req.on("error", () => {
      resolve({ status: 0, ms: performance.now() - start });
    });
    req.end();
  });
}

function loginTestUser(username: string): Promise<string | null> {
  return new Promise((resolve) => {
    const payload = JSON.stringify({ username, password: "loadtest-password" });
    const req = transport.request(
      {
        hostname: parsedBase.hostname,
        port: parsedBase.port || (isHttps ? 443 : 80),
        path: "/api/auth/login",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
        },
        agent: httpAgent,
      },
      (res) => {
        res.resume();
        const setCookie = res.headers["set-cookie"] ?? [];
        const sessionPair = setCookie
          .map((c) => c.split(";")[0])
          .find((c) => c.startsWith("iiitt_session="));
        resolve(res.statusCode === 200 || res.statusCode === 201 ? sessionPair ?? null : null);
      }
    );
    req.setTimeout(10_000, () => {
      req.destroy();
      resolve(null);
    });
    req.on("error", () => resolve(null));
    req.write(payload);
    req.end();
  });
}

async function main() {
  console.log(`\n=== IIITT Sports Campus NAT Load Test ===`);
  console.log(`Target:           ${BASE_URL}`);
  console.log(`SSE Streams:      ${SSE_CLIENTS} concurrent guests (single shared IP)`);
  console.log(`HTTP Burst:       ${HTTP_REQUESTS} requests @ ${HTTP_CONCURRENCY} concurrency\n`);

  // 1. Preflight health check
  const health = await runSingleGet("/api/health");
  if (health.status !== 200) {
    console.error(`FATAL: ${BASE_URL}/api/health returned HTTP ${health.status}. Start the server first!`);
    process.exit(1);
  }
  console.log(`[1/3] Server healthy (${Math.round(health.ms)}ms). Opening ${SSE_CLIENTS} SSE streams...`);

  // 1b. Collect optional authenticated cookies for session-backed traffic
  const authCookies: string[] = [];
  if (LOADTEST_COOKIE) {
    authCookies.push(LOADTEST_COOKIE);
  }
  if (LOADTEST_AUTH_USERS.length > 0) {
    const loggedIn = await Promise.all(LOADTEST_AUTH_USERS.map((u) => loginTestUser(u)));
    for (const c of loggedIn) {
      if (c) authCookies.push(c);
    }
  }
  const activeEndpoints = authCookies.length > 0 ? [...ENDPOINTS, "/api/notifications"] : ENDPOINTS;

  // 2. Ramp up SSE streams in batches of 100
  const sseHandles: Array<{ connected: boolean; status: number; close: () => void; wasDropped: () => boolean }> = [];
  const BATCH_SIZE = 100;
  const sseStart = performance.now();
  for (let i = 0; i < SSE_CLIENTS; i += BATCH_SIZE) {
    const batchCount = Math.min(BATCH_SIZE, SSE_CLIENTS - i);
    const batch = await Promise.all(
      Array.from({ length: batchCount }, (_, j) => openSseClient(i + j))
    );
    sseHandles.push(...batch);
  }
  const sseConnected = sseHandles.filter((h) => h.connected).length;
  const sseFailed = sseHandles.length - sseConnected;
  console.log(
    `      SSE ramp-up complete in ${Math.round(performance.now() - sseStart)}ms: ${sseConnected}/${SSE_CLIENTS} connected, ${sseFailed} failed.`
  );

  // 3. Fire HTTP burst while all SSE streams remain open
  console.log(`[2/3] Firing ${HTTP_REQUESTS} concurrent API requests while ${sseConnected} SSE streams stay open...`);
  const latencies: number[] = [];
  const statusCounts: Record<string, number> = {};
  let nextIdx = 0;
  const httpStart = performance.now();

  const workers = Array.from({ length: HTTP_CONCURRENCY }, async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= HTTP_REQUESTS) break;
      const endpoint = activeEndpoints[idx % activeEndpoints.length];
      const cookie = authCookies.length > 0 ? authCookies[idx % authCookies.length] : undefined;
      const result = await runSingleGet(endpoint, cookie);
      latencies.push(result.ms);
      const key = String(result.status);
      statusCounts[key] = (statusCounts[key] ?? 0) + 1;
    }
  });

  await Promise.all(workers);
  const httpTotalMs = performance.now() - httpStart;

  // Hold SSE connections briefly to detect any unexpected eviction/drops
  console.log(`[3/3] Holding SSE streams for ${HOLD_SSE_MS}ms to verify stability...`);
  await new Promise((r) => setTimeout(r, HOLD_SSE_MS));
  const droppedDuringTest = sseHandles.filter((h) => h.connected && h.wasDropped()).length;

  // Clean up all sockets
  for (const h of sseHandles) {
    h.close();
  }
  httpAgent.destroy();

  // Print report
  latencies.sort((a, b) => a - b);
  const rps = Math.round((HTTP_REQUESTS / (httpTotalMs / 1000)) * 10) / 10;
  const count200 = statusCounts["200"] ?? 0;
  const count401 = statusCounts["401"] ?? 0;
  const count403 = statusCounts["403"] ?? 0;
  const count409 = statusCounts["409"] ?? 0;
  const count429 = statusCounts["429"] ?? 0;
  const count5xx = Object.entries(statusCounts)
    .filter(([code]) => Number(code) >= 500 || code === "0" || code === "408")
    .reduce((sum, [, n]) => sum + n, 0);

  console.log(`\n=== Load Test Results ===`);
  console.log(`Auth Sessions:    ${authCookies.length} active cookie(s)`);
  console.log(`SSE Connected:    ${sseConnected}/${SSE_CLIENTS} (dropped during test: ${droppedDuringTest})`);
  console.log(`HTTP Throughput:  ${rps} req/sec (${HTTP_REQUESTS} reqs in ${Math.round(httpTotalMs)}ms)`);
  console.log(`HTTP Statuses:    ${JSON.stringify(statusCounts)}`);
  console.log(
    `Error Breakdown:  401=${count401} | 403=${count403} | 409=${count409} | 429=${count429} | 5xx/timeout=${count5xx}`
  );
  console.log(
    `HTTP Latency:     p50=${percentile(latencies, 50)}ms | p95=${percentile(latencies, 95)}ms | p99=${percentile(latencies, 99)}ms`
  );

  const passed =
    sseFailed === 0 &&
    droppedDuringTest === 0 &&
    count401 === 0 &&
    count403 === 0 &&
    count409 === 0 &&
    count429 === 0 &&
    count5xx === 0 &&
    count200 === HTTP_REQUESTS;
  console.log(`\nVERDICT:          ${passed ? "PASS — Campus NAT & burst checks green!" : "FAIL — See counts above."}\n`);
  if (!passed) process.exit(1);
}

main().catch((err) => {
  console.error("[LOADTEST ERROR]", err);
  process.exit(1);
});