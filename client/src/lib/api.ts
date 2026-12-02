export class ApiError extends Error {
  status: number;
  idempotencyKey?: string;
  constructor(status: number, message: string, idempotencyKey?: string) {
    super(message);
    this.status = status;
    this.idempotencyKey = idempotencyKey;
  }
}

export interface ApiFetchOptions extends RequestInit {
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const inFlightGets = new Map<string, Promise<unknown>>();

async function executeApiFetch<T>(url: string, options: ApiFetchOptions): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, signal: externalSignal, ...fetchOptions } = options;
  const isFormData = fetchOptions.body instanceof FormData;
  const headers: Record<string, string> = isFormData
    ? {}
    : { "Content-Type": "application/json" };

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  const rawHeaders = (fetchOptions.headers as Record<string, string> | undefined) ?? {};
  const requestIdempotencyKey =
    rawHeaders["X-Idempotency-Key"] || rawHeaders["x-idempotency-key"];

  let res: Response;
  try {
    res = await fetch(url, {
      credentials: "include",
      ...fetchOptions,
      signal: controller.signal,
      headers: {
        ...headers,
        ...rawHeaders,
      },
    });
  } catch (err) {
    if (timedOut) {
      throw new ApiError(
        408,
        "Request timed out. Campus network may be congested — please try again.",
        requestIdempotencyKey
      );
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { error: text };
    }
  }

  if (!res.ok) {
    const msg =
      typeof parsed.error === "string"
        ? parsed.error
        : `Request failed with status ${res.status}`;
    throw new ApiError(res.status, msg, requestIdempotencyKey);
  }

  return parsed as T;
}

export async function apiFetch<T>(url: string, options: ApiFetchOptions = {}): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const canDedupe = method === "GET" && !options.signal && !options.body;

  if (canDedupe) {
    const existing = inFlightGets.get(url);
    if (existing) {
      return existing as Promise<T>;
    }
    const promise = executeApiFetch<T>(url, options).finally(() => {
      inFlightGets.delete(url);
    });
    inFlightGets.set(url, promise);
    return promise;
  }

  return executeApiFetch<T>(url, options);
}

export function formatIST(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}