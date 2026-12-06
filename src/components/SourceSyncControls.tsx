import { useCallback, useEffect, useRef, useState } from "react";
import { createSyncClient } from "../core/syncClient";
import { SYNC_SOURCE, type ConnectionStatus, type SourceConnection, type SyncResult } from "../syncTypes";

type PendingOperation = "bind" | "sync" | "unbind";

const INITIAL_CONNECTION: SourceConnection = {
  source: SYNC_SOURCE, status: "unbound", bound: false, identity: null,
  lastAttemptAt: null, lastSuccessAt: null, error: null,
};

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  unbound: "未绑定", binding: "正在验证 Token", ready: "已绑定", syncing: "正在同步",
  auth_required: "需要重新绑定", error: "操作失败",
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "本地同步请求失败";
}

export function useSourceSync(onSynced: (result: SyncResult) => void) {
  const abort = useRef(new AbortController());
  const client = useRef(createSyncClient(fetch, () => abort.current.signal)).current;
  const [connection, setConnection] = useState(INITIAL_CONNECTION);
  const [pending, setPending] = useState<PendingOperation>();
  const [serviceError, setServiceError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const operationInFlight = useRef(false);
  const revision = useRef(0);
  const listRevision = useRef(0);
  const syncedCallback = useRef(onSynced);
  useEffect(() => { syncedCallback.current = onSynced; }, [onSynced]);

  const refresh = useCallback(async () => {
    const request = ++listRevision.current;
    const started = revision.current;
    try {
      const sources = await client.list();
      if (request !== listRevision.current) return;
      if (started === revision.current) {
        const active = sources.find(item => item.source === SYNC_SOURCE);
        if (active) setConnection(active);
      }
      setServiceError(null);
    } catch (error) {
      if (request === listRevision.current) setServiceError(errorText(error));
    } finally {
      if (request === listRevision.current) setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    if (abort.current.signal.aborted) abort.current = new AbortController();
    void refresh();
    return () => {
      abort.current.abort();
      revision.current++;
      listRevision.current++;
      operationInFlight.current = false;
    };
  }, [refresh]);

  const running = connection.status === "binding" || connection.status === "syncing";
  useEffect(() => {
    if (!running || pending) return;
    const timer = window.setInterval(() => { void refresh(); }, 1_500);
    return () => window.clearInterval(timer);
  }, [running, pending, refresh]);

  const run = async (operation: PendingOperation, token?: string): Promise<boolean> => {
    if (operationInFlight.current || running) return false;
    if (operation === "sync" && (!connection.bound || connection.status === "auth_required")) return false;
    operationInFlight.current = true;
    const started = ++revision.current;
    setPending(operation);
    setError(undefined);
    try {
      if (operation === "sync") {
        const result = await client.sync();
        if (started !== revision.current) return false;
        syncedCallback.current(result);
        setConnection(result.connection);
      } else {
        const next = operation === "bind" ? await client.bind(token) : await client.unbind();
        if (started !== revision.current) return false;
        setConnection(next);
      }
      setServiceError(null);
      return true;
    } catch (error) {
      if (started === revision.current) setError(errorText(error));
      return false;
    } finally {
      if (started === revision.current) {
        revision.current++;
        operationInFlight.current = false;
        setPending(undefined);
        void refresh();
      }
    }
  };

  return { connection, pending, serviceError, loading, error, refresh, run };
}

type SourceSyncController = ReturnType<typeof useSourceSync>;

export function SourceSyncControls({ controller }: { controller: SourceSyncController }) {
  const [token, setToken] = useState("");
  const [editingToken, setEditingToken] = useState(false);
  const connection = controller.connection;
  const operation = controller.pending;
  const running = connection.status === "binding" || connection.status === "syncing";
  const busy = Boolean(operation) || running;
  const showToken = !connection.bound || connection.status === "auth_required" || editingToken;
  const canUnbind = connection.bound || running || Boolean(operation) || connection.status !== "unbound";
  const error = controller.error ?? connection.error;
  const status = operation === "unbind" ? "正在清除绑定" : operation === "sync" ? "正在同步" : operation === "bind" ? "正在建立绑定" : STATUS_LABEL[connection.status];

  const bind = async () => {
    if (!showToken) {
      setEditingToken(true);
      return;
    }
    if (await controller.run("bind", token)) {
      setToken("");
      setEditingToken(false);
    }
  };

  return <div className="source-sync-controls">
    <div className="source-connection-heading">
      <span className={`source-connection-status ${connection.status}`} role="status">{controller.loading ? "正在读取绑定" : status}</span>
      {connection.identity && <span className="source-identity" title={connection.identity.id}>{connection.identity.label}{connection.identity.cardId ? ` · 卡 ${connection.identity.cardId}` : ""}</span>}
    </div>
    {showToken && <label className="source-token">
      <span>个人 API Token</span>
      <input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder="首次绑定时填写" autoComplete="off" disabled={busy} />
    </label>}
    <div className="source-actions source-sync-actions">
      <button type="button" disabled={busy || controller.loading || (showToken && !token.trim())} onClick={() => { void bind(); }}>
        {showToken ? "保存 Token" : "更换 Token"}
      </button>
      <button type="button" className="primary" disabled={busy || controller.loading || !connection.bound || connection.status === "auth_required"} onClick={() => { void controller.run("sync"); }}>
        {operation === "sync" || connection.status === "syncing" ? "正在同步" : "同步成绩"}
      </button>
      {canUnbind && <button type="button" className="source-unbind-button" disabled={busy || controller.loading} onClick={async () => {
        if (await controller.run("unbind")) { setToken(""); setEditingToken(false); }
      }}>解绑</button>}
    </div>
    <div className="source-sync-history">
      <span>最近成功：{connection.lastSuccessAt ? new Date(connection.lastSuccessAt).toLocaleString("zh-CN") : "尚未同步"}</span>
      {connection.lastAttemptAt && <span>最近尝试：{new Date(connection.lastAttemptAt).toLocaleString("zh-CN")}</span>}
    </div>
    {error && <p className="source-sync-error" role="alert">{error}</p>}
  </div>;
}
