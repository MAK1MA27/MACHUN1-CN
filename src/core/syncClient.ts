import { isIosApp } from "./iosBridge";
import { iosApiFetch } from "./iosWorkspace";
import { SYNC_SOURCE, type SourceConnection, type SyncResult } from "../syncTypes";

export const LOCAL_SERVICE_MESSAGE = "无法连接服务，请检查网络及后台服务；当前页面数据保留。";

export class SyncClientError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = "SyncClientError";
  }
}

export function createSyncClient(fetcher: typeof fetch = fetch, signal?: () => AbortSignal) {
  async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    const requestSignal = signal?.();
    let response: Response;
    try {
      response = await (isIosApp() ? iosApiFetch : fetcher)(`/api/sources${path}`, {
        method,
        ...(requestSignal ? { signal: requestSignal } : {}),
        headers: method === "GET"
          ? { Accept: "application/json" }
          : { Accept: "application/json", "Content-Type": "application/json", "X-Machun-Request": "1" },
        ...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }),
      });
    } catch {
      throw new SyncClientError("service_unavailable", LOCAL_SERVICE_MESSAGE);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new SyncClientError("invalid_response", LOCAL_SERVICE_MESSAGE);
    }
    if (requestSignal?.aborted) throw new SyncClientError("cancelled", "请求已取消");
    if (!response.ok) {
      const failure = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
      throw new SyncClientError(
        typeof failure.code === "string" ? failure.code : "request_failed",
        typeof failure.error === "string" ? failure.error : `本地同步请求失败（HTTP ${response.status}）`,
      );
    }
    return payload as T;
  }

  return {
    async list(): Promise<SourceConnection[]> {
      const payload = await request<{ sources: SourceConnection[] }>("");
      if (!payload || !Array.isArray(payload.sources)) {
        throw new SyncClientError("invalid_response", LOCAL_SERVICE_MESSAGE);
      }
      return payload.sources;
    },
    async bind(token?: string): Promise<SourceConnection> {
      const body = { token: token?.trim() ?? "" };
      if (!body.token) throw new SyncClientError("token_required", "请输入落雪个人 API Token");
      return (await request<{ connection: SourceConnection }>(`/${SYNC_SOURCE}/bind`, "POST", body)).connection;
    },
    sync(): Promise<SyncResult> {
      return request<SyncResult>(`/${SYNC_SOURCE}/sync`, "POST");
    },
    async unbind(): Promise<SourceConnection> {
      return (await request<{ connection: SourceConnection }>(`/${SYNC_SOURCE}/binding`, "DELETE")).connection;
    },
  };
}

export type SyncClient = ReturnType<typeof createSyncClient>;
