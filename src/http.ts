import type { ClientConfig, HttpMethod } from "./types.js";

const DEFAULT_TIMEOUT_MS = 20_000;

export class HttpClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly userAgent: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: ClientConfig = {}) {
    this.baseUrl = (config.apiBaseUrl ?? "https://api.yt1s.cx/api/v1").replace(/\/$/, "");
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.userAgent = config.userAgent ?? "ytmp3-typescript-client/0.1.0";
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async request<T>(method: HttpMethod, path: string, options?: {
    query?: Record<string, string | number | undefined>;
    body?: Record<string, unknown>;
    jwt?: string;
    timeoutMs?: number;
  }): Promise<T> {
    const url = new URL(`${this.baseUrl}${path}`);

    if (options?.query) {
      for (const [key, value] of Object.entries(options.query)) {
        if (value !== undefined) {
          url.searchParams.set(key, String(value));
        }
      }
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options?.timeoutMs ?? this.timeoutMs);

    try {
      const headers: Record<string, string> = {
        "Accept": "application/json",
        "User-Agent": this.userAgent
      };

      if (options?.jwt) {
        headers.Authorization = `Bearer ${options.jwt}`;
      }

      if (method === "POST") {
        headers["Content-Type"] = "application/json";
      }

      const response = await this.fetchImpl(url, {
        method,
        headers,
        body: method === "POST" ? JSON.stringify(options?.body ?? {}) : undefined,
        signal: controller.signal
      });

      const text = await response.text();
      const payload = text ? safeJsonParse(text) : {};

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${extractErrorMessage(payload)}`);
      }

      return payload as T;
    } finally {
      clearTimeout(timeout);
    }
  }
}

function safeJsonParse(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return { message: value };
  }
}

function extractErrorMessage(payload: unknown): string {
  if (!payload || typeof payload !== "object") {
    return "request failed";
  }

  const candidate = payload as Record<string, unknown>;
  return String(candidate.message ?? candidate.error ?? "request failed");
}
