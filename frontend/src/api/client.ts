// Thin fetch wrapper over the SyncGuard API (docs/API_CONTRACT.md).
// Every call returns the unwrapped `data` of the success envelope or throws.

import type {
  AuditItem,
  ClientSyncState,
  ConflictItem,
  Health,
  Operation,
  PullResponse,
  PushResponse,
  RecordHistory,
  RegisteredClient,
  Strategy,
} from "./types";

export const API_URL: string = (import.meta.env.VITE_API_URL ?? "http://localhost:4000/api").replace(/\/+$/, "");

const TIMEOUT_MS = 10_000;

/** The server answered with an error envelope or a non-2xx status. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** The request never got an answer (server down, offline, timeout, CORS). Safe to retry. */
export class NetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NetworkError";
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  apiKey?: string;
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
}

function buildUrl(path: string, query?: RequestOptions["query"]): string {
  const url = new URL(API_URL + path);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  return url.toString();
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.apiKey) headers.Authorization = `Bearer ${options.apiKey}`;

  let response: Response;
  try {
    response = await fetch(buildUrl(path, options.query), {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const reason = err instanceof DOMException && err.name === "TimeoutError" ? "request timed out" : "server unreachable";
    throw new NetworkError(`Network error: ${reason}`);
  }

  let body: { success?: boolean; data?: unknown; error?: { code?: string; message?: string; details?: unknown } };
  try {
    body = await response.json();
  } catch {
    throw new ApiError(response.status, "BAD_RESPONSE", `Unexpected response (HTTP ${response.status})`);
  }

  if (!response.ok || body.success === false) {
    throw new ApiError(
      response.status,
      body.error?.code ?? `HTTP_${response.status}`,
      body.error?.message ?? `Request failed (HTTP ${response.status})`,
      body.error?.details,
    );
  }
  return body.data as T;
}

/** Short human-readable description of any error thrown by this module. */
export function describeError(err: unknown): string {
  if (err instanceof ApiError) return `${err.code}: ${err.message}`;
  if (err instanceof Error) return err.message;
  return String(err);
}

export const api = {
  /** GET /health. A 503 still carries a body, so it is reported as degraded instead of thrown. */
  async health(): Promise<Health> {
    try {
      return await request<Health>("/health");
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) return { status: "degraded", db: "down", time: new Date().toISOString() };
      throw err;
    }
  },

  registerClient(name: string, priority: number): Promise<RegisteredClient> {
    return request<RegisteredClient>("/clients", { method: "POST", body: { name, priority } });
  },

  me(apiKey: string): Promise<ClientSyncState> {
    return request<ClientSyncState>("/clients/me", { apiKey });
  },

  push(apiKey: string, operations: Operation[], strategy: Strategy): Promise<PushResponse> {
    return request<PushResponse>("/sync/push", { method: "POST", apiKey, body: { operations, strategy } });
  },

  /** Omit `since` to continue from the cursor the server stores for this client. */
  pull(apiKey: string, params: { since?: number; limit?: number } = {}): Promise<PullResponse> {
    return request<PullResponse>("/sync/pull", { apiKey, query: params });
  },

  conflicts(apiKey: string, params: { recordId?: string; limit?: number } = {}): Promise<{ items: ConflictItem[] }> {
    return request<{ items: ConflictItem[] }>("/conflicts", { apiKey, query: params });
  },

  audit(apiKey: string, params: { recordId?: string; limit?: number } = {}): Promise<{ items: AuditItem[] }> {
    return request<{ items: AuditItem[] }>("/audit", { apiKey, query: params });
  },

  history(apiKey: string, recordId: string): Promise<RecordHistory> {
    return request<RecordHistory>(`/records/${encodeURIComponent(recordId)}/history`, { apiKey });
  },
};
