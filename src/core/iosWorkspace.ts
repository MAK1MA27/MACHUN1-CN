import { SyncError } from '../../server/provider';
import { LxnsProvider } from '../../server/providers/lxns';
import type { WorkspaceSnapshot, WorkspaceResult } from '../accountTypes';
import detailData from '../data/song-chart-details.json';
import { SYNC_SOURCE, type SourceConnection, type SyncResult } from '../syncTypes';
import type { LocalState } from '../types';
import { CATALOG_DATE, CATALOG_VERSION, catalog, catalogByKey } from './catalog';
import { callIos } from './iosBridge';
import { calculateChartRating } from './rating';
import { importSourcePayload } from './sources';
import { EMPTY_STATE } from './storage';
import { mergeSyncResult } from './sync';
import { applyWorkspaceAction, mergeLegacyWorkspace, parseLegacyWorkspace, validateWorkspaceAction, type WorkspaceMutation } from './workspaceActions';

type StorageKey = 'workspace' | 'source';

const unbound = (): SourceConnection => ({
  source: SYNC_SOURCE, status: 'unbound', bound: false, identity: null,
  lastAttemptAt: null, lastSuccessAt: null, error: null,
});

function invalid(error: unknown) {
  return new SyncError('INVALID_REQUEST', error instanceof Error ? error.message : '工作区请求格式无效。', 400);
}

function visibleWorkspace(snapshot: WorkspaceSnapshot): WorkspaceSnapshot {
  const scores: LocalState['scores'] = {};
  for (const [key, record] of Object.entries(snapshot.state.scores)) {
    const chart = catalogByKey.get(key);
    if (chart) scores[key] = {
      ...record, title: chart.title, constant: chart.constant,
      rating: calculateChartRating(record.score, chart.constant),
    };
  }
  return { ...snapshot, state: { ...snapshot.state, scores } };
}

export function createIosApiFetch(call: typeof callIos = callIos): typeof fetch {
  let workspaceWrites: Promise<unknown> = Promise.resolve();
  let sourceLoad: Promise<SourceConnection> | undefined;
  let sourceBusy = false;

  const lxns = new LxnsProvider(async (input, init) => {
    const token = new Headers(init?.headers).get('X-User-Token');
    const { status, body } = await call<{ status: number; body: string }>('lxns.request', {
      scores: String(input).endsWith('/scores'), ...(token ? { token } : {}),
    });
    return new Response([204, 205, 304].includes(status) ? null : body, { status });
  });

  async function write(key: StorageKey, value: object): Promise<void> {
    if (await call<boolean>('storage.write', { key, value }) !== true) throw new Error('本机数据保存失败。');
  }

  async function getWorkspace(): Promise<WorkspaceSnapshot> {
    return await call<WorkspaceSnapshot | null>('storage.read', { key: 'workspace' }) ?? {
      state: structuredClone(EMPTY_STATE), revision: 0, legacyMigrated: false, exportNickname: '',
    };
  }

  function changeWorkspace(
    mutate: (state: LocalState) => WorkspaceMutation,
    { migrate = false, replace = false } = {},
  ): Promise<WorkspaceResult> {
    const task = workspaceWrites.then(async () => {
      const stored = await getWorkspace();
      const before = visibleWorkspace(stored);
      if (migrate && before.legacyMigrated) {
        return { ...before, notice: '旧浏览器数据已经迁移，未重复导入。' };
      }
      let result: WorkspaceMutation;
      try { result = mutate(before.state); } catch (error) { throw invalid(error); }
      const snapshot = {
        state: result.state, revision: before.revision + 1,
        legacyMigrated: migrate || before.legacyMigrated,
        exportNickname: result.exportNickname ?? before.exportNickname,
      };
      // A catalog refresh can hide removed charts. Preserve those rows until the user clears or replaces data.
      const state = replace ? snapshot.state : {
        ...snapshot.state,
        scores: {
          ...Object.fromEntries(Object.entries(stored.state.scores).filter(([key]) => !catalogByKey.has(key))),
          ...snapshot.state.scores,
        },
      };
      await write('workspace', { ...snapshot, state });
      return { ...snapshot, notice: result.notice, report: result.report };
    });
    workspaceWrites = task.catch(() => undefined);
    return task;
  }

  function getConnection(): Promise<SourceConnection> {
    sourceLoad ??= Promise.all([
      call<SourceConnection | null>('storage.read', { key: 'source' }),
      call<boolean>('token.present'),
    ]).then(([saved, tokenPresent]) => saved?.identity && tokenPresent
      ? { ...saved, status: 'ready' as const, bound: true, error: null }
      : unbound()).catch(error => {
      sourceLoad = undefined;
      throw error;
    });
    return sourceLoad;
  }

  async function sourceOperation<T>(work: (connection: SourceConnection) => Promise<T>): Promise<T> {
    if (sourceBusy) throw new SyncError('BUSY', '该来源正在处理，请等待完成。', 409);
    sourceBusy = true;
    try {
      const connection = await getConnection();
      try { return await work(connection); } catch (error) {
        const safe = error instanceof SyncError ? error : new SyncError('SERVICE_ERROR', '无法保存落雪状态，请稍后重试。', 500);
        connection.status = safe.code === 'AUTH_REQUIRED' || safe.code === 'IDENTITY_CHANGED' ? 'auth_required' : 'error';
        connection.error = safe.message;
        throw safe;
      }
    } finally { sourceBusy = false; }
  }

  async function setToken(token: string | null) {
    if (await call<boolean>('token.write', { token }) !== true) throw new Error('无法保存落雪 Token。');
  }

  async function bind(connection: SourceConnection, token: unknown) {
    if (typeof token !== 'string' || !token.trim() || token.length > 4096 || /[\x00-\x1f]/.test(token)) {
      throw new SyncError('INVALID_TOKEN', '请输入有效的落雪个人 API Token。', 400);
    }
    const previous = { ...connection };
    Object.assign(connection, { status: 'binding', error: null });
    const identity = await lxns.identify(token.trim());
    const next: SourceConnection = { ...unbound(), status: 'ready', identity, bound: true };
    await write('source', next);
    try { await setToken(token.trim()); } catch (error) {
      await write('source', previous).catch(() => { sourceLoad = undefined; });
      throw error;
    }
    return { connection: Object.assign(connection, next) };
  }

  async function unbind(connection: SourceConnection) {
    const next = unbound();
    await setToken(null);
    Object.assign(connection, next);
    await write('source', next);
    return { connection };
  }

  async function sync(connection: SourceConnection): Promise<SyncResult> {
    if (!connection.identity || !connection.bound) throw new SyncError('NOT_BOUND', '请先绑定落雪。', 409);
    Object.assign(connection, { status: 'syncing', error: null, lastAttemptAt: new Date().toISOString() });
    await write('source', connection);
    // An empty transport token makes the native request read the existing Keychain item.
    const { identity, scores } = await lxns.fetchScores('', connection.identity);
    const { state, report } = importSourcePayload(scores, SYNC_SOURCE, EMPTY_STATE, catalogByKey);
    if (report.parsedScores > 0 && report.invalidEntries === report.parsedScores) {
      throw new SyncError('INVALID_RESPONSE', '来源返回的成绩字段无法识别，本次未更新成绩。');
    }
    const result: SyncResult = { source: SYNC_SOURCE, records: Object.values(state.scores), report, connection };
    const workspace = await changeWorkspace(state => mergeSyncResult(state, result));
    Object.assign(connection, { status: 'ready', identity, lastSuccessAt: new Date().toISOString() });
    // Score commit stays authoritative if writing sync history fails and the operation is retried.
    await write('source', connection).catch(() => undefined);
    return { ...result, workspace, report: workspace.report ?? report };
  }

  const songIds = [...new Set(catalog.map(chart => chart.id))];

  return async (input, init) => {
    init?.signal?.throwIfAborted();
    const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname : new URL(input.url).pathname;
    const method = init?.method ?? 'GET';
    let result: unknown;
    try {
      const body: Record<string, unknown> = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      switch (`${method} ${path}`) {
        case 'GET /api/catalog':
          result = { date: CATALOG_DATE, version: CATALOG_VERSION, charts: catalog, details: detailData };
          break;
        case 'GET /api/workspace':
          await workspaceWrites;
          result = visibleWorkspace(await getWorkspace());
          break;
        case 'POST /api/workspace/actions':
          try { validateWorkspaceAction(body); } catch (error) { throw invalid(error); }
          result = await changeWorkspace(state => applyWorkspaceAction(state, body), {
            replace: body.type === 'clear' || (body.type === 'backup' && body.mode === 'replace'),
          });
          break;
        case 'POST /api/workspace/migrate': {
          let legacy: LocalState;
          try { legacy = parseLegacyWorkspace(body); } catch (error) { throw invalid(error); }
          result = await changeWorkspace(state => mergeLegacyWorkspace(state, legacy), { migrate: true });
          break;
        }
        case 'GET /api/sources':
          result = { sources: [await getConnection()] };
          break;
        case 'POST /api/sources/lxns/bind':
          result = await sourceOperation(connection => bind(connection, body.token));
          break;
        case 'DELETE /api/sources/lxns/binding':
          result = await sourceOperation(unbind);
          break;
        case 'POST /api/sources/lxns/sync':
          result = await sourceOperation(sync);
          break;
        case 'GET /api/covers/status':
          result = await call('covers.status', { songIds });
          break;
        case 'POST /api/covers/download':
          result = await call('covers.start', { songIds });
          break;
        default:
          throw new SyncError('NOT_FOUND', '接口不存在。', 404);
      }
    } catch (error) {
      const failure = error instanceof SyncError ? error : new SyncError('SERVICE_ERROR', '本机数据操作失败，请稍后重试。', 500);
      return new Response(JSON.stringify({ error: failure.message, code: failure.code }), { status: failure.status });
    }
    init?.signal?.throwIfAborted();
    return new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json' } });
  };
}

export const iosApiFetch = createIosApiFetch();
