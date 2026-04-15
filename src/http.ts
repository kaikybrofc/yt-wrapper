import type { ClientConfig, HttpMethod } from "./types.js";

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_RETRY_MAX_ATTEMPTS = 3;
const DEFAULT_RETRY_BACKOFF_MS = 400;
const DEFAULT_RETRY_STATUS_CODES = [429, 500, 502, 503, 504];
const DEFAULT_API_BASE_URL = "https://api.yt1s.cx/api/v1";

export class HttpRequestError extends Error {
  public readonly status: number;
  public readonly payload: unknown;
  public readonly url: string;

  constructor(status: number, message: string, payload: unknown, url: string) {
    super(message);
    this.name = "HttpRequestError";
    this.status = status;
    this.payload = payload;
    this.url = url;
  }
}

export class HttpClient {
  private readonly baseUrls: string[];
  private readonly timeoutMs: number;
  private readonly userAgent: string;
  private readonly fetchImpl: typeof fetch;
  private readonly retryMaxAttempts: number;
  private readonly retryBackoffMs: number;
  private readonly retryStatusCodes: Set<number>;

  constructor(config: ClientConfig = {}) {
    const provided = [config.apiBaseUrl, ...(config.apiBaseUrls ?? [])]
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .map((item) => item.replace(/\/$/, ""));

    this.baseUrls = uniqueValues(provided.length > 0 ? provided : [DEFAULT_API_BASE_URL]);
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.userAgent = config.userAgent ?? "yt-wrapper/0.1.1";
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.retryMaxAttempts = Math.max(1, config.retryMaxAttempts ?? DEFAULT_RETRY_MAX_ATTEMPTS);
    this.retryBackoffMs = Math.max(0, config.retryBackoffMs ?? DEFAULT_RETRY_BACKOFF_MS);
    this.retryStatusCodes = new Set(config.retryStatusCodes ?? DEFAULT_RETRY_STATUS_CODES);
  }

  async request<T>(method: HttpMethod, path: string, options?: {
    query?: Record<string, string | number | undefined>;
    body?: Record<string, unknown>;
    jwt?: string;
    timeoutMs?: number;
    fallbackPaths?: string[];
  }): Promise<T> {
    const paths = uniqueValues([path, ...(options?.fallbackPaths ?? [])]);
    let lastError: Error | null = null;

    for (const requestPath of paths) {
      for (const baseUrl of this.baseUrls) {
        for (let attempt = 1; attempt <= this.retryMaxAttempts; attempt += 1) {
          try {
            return await this.requestOnce<T>(method, baseUrl, requestPath, options);
          } catch (error) {
            const shouldRetry = isRetryableError(error, this.retryStatusCodes);
            const isLastAttempt = attempt >= this.retryMaxAttempts;
            if (!shouldRetry || isLastAttempt) {
              lastError = toError(error);
              break;
            }

            const backoffMs = this.retryBackoffMs * attempt;
            if (backoffMs > 0) {
              await sleep(backoffMs);
            }
          }
        }
      }
    }

    throw lastError ?? new Error("HTTP request failed");
  }

  private async requestOnce<T>(method: HttpMethod, baseUrl: string, path: string, options?: {
    query?: Record<string, string | number | undefined>;
    body?: Record<string, unknown>;
    jwt?: string;
    timeoutMs?: number;
  }): Promise<T> {
    const url = new URL(`${baseUrl}${path}`);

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
        const message = `HTTP ${response.status}: ${extractErrorMessage(payload)}`;
        throw new HttpRequestError(response.status, message, payload, url.toString());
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
  const nested = asRecord(candidate.data);

  const message =
    asString(candidate.message) ??
    asString(candidate.error) ??
    asString(nested.message) ??
    asString(nested.error) ??
    "request failed";

  return normalizeMessage(message);
}

function normalizeMessage(value: string): string {
  const singleLine = value.replace(/\s+/g, " ").trim();
  return singleLine.length > 240 ? `${singleLine.slice(0, 240)}...` : singleLine;
}

function isRetryableError(error: unknown, retryStatusCodes: Set<number>): boolean {
  if (error instanceof HttpRequestError) {
    return retryStatusCodes.has(error.status);
  }

  const message = String((error as Error)?.message ?? "");
  return message.includes("AbortError") || message.includes("fetch failed") || message.includes("ECONN");
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object") {
    return value as Record<string, unknown>;
  }

  return {};
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function uniqueValues(values: string[]): string[] {
  return [...new Set(values)];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function toError(value: unknown): Error {
  if (value instanceof Error) {
    return value;
  }

  return new Error(String(value));
}
