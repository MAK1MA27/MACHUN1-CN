import { importSourcePayload } from "../src/core/sources";
import { catalogByKey } from "../src/core/catalog";
import { EMPTY_STATE } from "../src/core/storage";
import { SYNC_SOURCE, type SourceConnection, type SyncResult } from "../src/syncTypes";
import { SyncError } from "./provider";
import type { SourceStore, SavedSource } from "./store";
import { LxnsProvider } from "./providers/lxns";

interface ManagerOptions {
  store: SourceStore;
  lxns?: LxnsProvider;
}

export function safeError(error: unknown): SyncError {
  if (error instanceof SyncError) return error;
  return new SyncError("SERVICE_ERROR", "本地服务无法完成操作，请检查网络和本地目录权限后重试。", 500);
}

export class SourceManager {
  private saved!: SavedSource;
  private connection!: SourceConnection;
  private task?: Promise<unknown>;
  private closing = false;
  private readonly lxns: LxnsProvider;

  constructor(private readonly options: ManagerOptions) {
    this.lxns = options.lxns ?? new LxnsProvider();
  }

  async initialize(): Promise<void> {
    await this.options.store.initialize();
    const saved = await this.options.store.load(SYNC_SOURCE);
    this.saved = saved;
    this.connection = {
      source: SYNC_SOURCE, status: saved.binding ? "ready" : "unbound", bound: Boolean(saved.binding),
      identity: saved.binding?.identity ?? null, lastAttemptAt: saved.lastAttemptAt,
      lastSuccessAt: saved.lastSuccessAt, error: null,
    };
  }

  connections(): SourceConnection[] {
    return [structuredClone(this.connection)];
  }

  private available(): void {
    if (this.closing) throw new SyncError("SHUTTING_DOWN", "服务正在关闭。", 503);
    if (this.task) throw new SyncError("BUSY", "该来源正在处理，请等待完成。", 409);
  }

  private operate<T>(work: () => Promise<T>): Promise<T> {
    const task = Promise.resolve().then(work).catch(error => {
      const safe = safeError(error);
      this.connection.status = safe.code === "AUTH_REQUIRED" || safe.code === "IDENTITY_CHANGED" ? "auth_required" : "error";
      this.connection.error = safe.message;
      throw safe;
    }).finally(() => { this.task = undefined; });
    this.task = task;
    return task;
  }

  async bind(token?: string): Promise<SourceConnection> {
    this.available();
    const normalized = token?.trim();
    if (!normalized || normalized.length > 4096 || /[\r\n\x00-\x1f]/.test(normalized)) {
      throw new SyncError("INVALID_TOKEN", "请输入有效的落雪个人 API Token。", 400);
    }
    this.connection.status = "binding";
    this.connection.error = null;
    return this.operate(async () => {
      const identity = await this.lxns.identify(normalized);
      const saved = { binding: { identity, token: normalized }, lastAttemptAt: null, lastSuccessAt: null };
      await this.options.store.save(SYNC_SOURCE, saved);
      this.saved = saved;
      Object.assign(this.connection, {
        status: "ready", bound: true, identity, error: null, lastAttemptAt: null, lastSuccessAt: null,
      });
      return structuredClone(this.connection);
    });
  }

  async unbind(): Promise<SourceConnection> {
    this.available();
    return this.operate(async () => {
      const saved = { binding: null, lastAttemptAt: null, lastSuccessAt: null };
      await this.options.store.save(SYNC_SOURCE, saved);
      this.saved = saved;
      Object.assign(this.connection, {
        status: "unbound", bound: false, identity: null, error: null, lastAttemptAt: null, lastSuccessAt: null,
      });
      return structuredClone(this.connection);
    });
  }

  async sync(): Promise<SyncResult> {
    this.available();
    const binding = this.saved.binding;
    if (!binding) throw new SyncError("NOT_BOUND", "请先绑定落雪。", 409);
    this.connection.status = "syncing";
    this.connection.error = null;
    const started = { ...this.saved, lastAttemptAt: new Date().toISOString() };
    this.connection.lastAttemptAt = started.lastAttemptAt;
    return this.operate(async () => {
      await this.options.store.save(SYNC_SOURCE, started);
      this.saved = started;
      const { identity, scores } = await this.lxns.fetchScores(binding.token, binding.identity);
      const { state, report } = importSourcePayload(scores, SYNC_SOURCE, EMPTY_STATE, catalogByKey);
      if (report.parsedScores > 0 && report.invalidEntries === report.parsedScores) {
        throw new SyncError("INVALID_RESPONSE", "来源返回的成绩字段无法识别，本次未更新成绩。");
      }
      const completedAt = new Date().toISOString();
      const saved = { ...this.saved, binding: { ...binding, identity }, lastSuccessAt: completedAt };
      await this.options.store.save(SYNC_SOURCE, saved);
      this.saved = saved;
      Object.assign(this.connection, { identity, lastSuccessAt: completedAt, status: "ready" });
      return { source: SYNC_SOURCE, records: Object.values(state.scores), report, connection: structuredClone(this.connection) };
    });
  }

  async close(): Promise<void> {
    this.closing = true;
    await this.task?.catch(() => undefined);
  }
}
