import type {
  ApiResponse,
  CreateTradePayload,
  TradeListQuery,
  TradeListResult,
  TradeListing,
} from "../../shared/types";

export class ApiClientError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  fetch?: typeof fetch;
  tokenProvider?: () => string | Promise<string>;
  onError?: (error: ApiClientError) => void;
  idempotencyKey?: () => string;
}

export class TradeApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly tokenProvider?: () => string | Promise<string>;
  private readonly onError?: (error: ApiClientError) => void;
  private readonly idempotencyKey: () => string;

  constructor(options: ApiClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.tokenProvider = options.tokenProvider;
    this.onError = options.onError;
    this.idempotencyKey = options.idempotencyKey ?? defaultIdempotencyKey;
    if (!this.fetchImpl) throw new Error("Fetch is unavailable");
  }

  createTrade(payload: CreateTradePayload, idempotencyKey?: string): Promise<ApiResponse<TradeListing>> {
    return this.request<TradeListing>("POST", "/trade/create", payload, idempotencyKey ?? this.idempotencyKey());
  }

  acceptTrade(tradeId: string, idempotencyKey?: string): Promise<ApiResponse<TradeListing>> {
    return this.request<TradeListing>("POST", "/trade/accept", { tradeId }, idempotencyKey ?? this.idempotencyKey());
  }

  cancelTrade(tradeId: string, idempotencyKey?: string): Promise<ApiResponse<TradeListing>> {
    return this.request<TradeListing>("POST", "/trade/cancel", { tradeId }, idempotencyKey ?? this.idempotencyKey());
  }

  async listTrades(query: TradeListQuery = {}): Promise<ApiResponse<TradeListResult>> {
    const params = new URLSearchParams();
    if (query.status) params.set("status", query.status);
    if (query.makerId) params.set("makerId", query.makerId);
    if (query.takerId) params.set("takerId", query.takerId);
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.cursor) params.set("cursor", query.cursor);
    const suffix = params.size ? `?${params.toString()}` : "";
    return this.request<TradeListResult>("GET", `/trade/list${suffix}`);
  }

  private async request<T>(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
    idempotencyKey?: string,
  ): Promise<ApiResponse<T>> {
    try {
      const headers: Record<string, string> = { Accept: "application/json" };
      if (body !== undefined) headers["Content-Type"] = "application/json";
      if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
      if (this.tokenProvider) {
        const token = await this.tokenProvider();
        if (token) headers.Authorization = `Bearer ${token}`;
      }
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const payload = await response.json().catch(() => null) as {
        ok?: boolean;
        data?: T;
        error?: string | { code?: string; message?: string };
        message?: string;
      } | null;
      if (!response.ok || payload?.ok === false) {
        const error = payload?.error;
        const code = typeof error === "string" ? error : error?.code || `HTTP_${response.status}`;
        const message = typeof error === "object" && error?.message
          ? error.message
          : payload?.message || `Request failed with status ${response.status}`;
        return this.fail<T>(new ApiClientError(code, message, response.status));
      }
      return { ok: true, data: payload && Object.prototype.hasOwnProperty.call(payload, "data") ? payload.data ?? null : payload as T, error: null };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Network request failed";
      return this.fail<T>(new ApiClientError("NETWORK_ERROR", message, 0));
    }
  }

  private fail<T>(error: ApiClientError): ApiResponse<T> {
    try {
      this.onError?.(error);
    } catch {
      return { ok: false, data: null, error: error.code, message: error.message };
    }
    return { ok: false, data: null, error: error.code, message: error.message };
  }
}

function defaultIdempotencyKey(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `trade-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
