import { describe, expect, it } from 'vitest';
import type { WorkspaceSnapshot } from '../accountTypes';
import { catalogByKey } from './catalog';
import type { callIos } from './iosBridge';
import { createIosApiFetch } from './iosWorkspace';
import { createSyncClient } from './syncClient';

function createTestPhone() {
  const stored = new Map<string, object>();
  const requests: Record<string, unknown>[] = [];
  let keychainToken: string | null = null;
  let rejectWrite = false;
  let playerName = '测试玩家';
  let getScores: () => Promise<unknown> = async () => [];
  const bridge = (async (operation, params = {}) => {
    switch (operation) {
      case 'storage.read': return structuredClone(stored.get(String(params.key)) ?? null);
      case 'storage.write':
        if (rejectWrite && params.key === 'workspace') throw new Error('database failure');
        stored.set(String(params.key), structuredClone(params.value as object));
        return true;
      case 'token.present': return Boolean(keychainToken);
      case 'token.write':
        keychainToken = params.token as string | null;
        return true;
      case 'lxns.request': {
        requests.push(params);
        const token = params.token ?? keychainToken;
        if (token !== 'working-token') return { status: 401, body: '' };
        const data = params.scores ? await getScores() : { friend_code: 123, name: playerName };
        return { status: 200, body: JSON.stringify({ success: true, data }) };
      }
      default: throw new Error('unexpected operation');
    }
  }) as typeof callIos;

  return {
    bridge, stored, requests,
    setPlayerName(name: string) { playerName = name; },
    setScores(loader: typeof getScores) { getScores = loader; },
    rejectWrites() { rejectWrite = true; },
  };
}

const chart = catalogByKey.get('3:MAS')!;
const chartId = `${chart.id}:${chart.difficulty}`;

function action(local: typeof fetch, body: object) {
  return local('/api/workspace/actions', { method: 'POST', body: JSON.stringify(body) });
}

async function workspace(local: typeof fetch): Promise<WorkspaceSnapshot> {
  return (await local('/api/workspace')).json();
}

describe('iOS workspace', () => {
  it('persists CSV scores, aliases and nickname across launches and restores a portable backup', async () => {
    const phone = createTestPhone();
    const local = createIosApiFetch(phone.bridge);
    expect((await action(local, { type: 'import', source: 'lxns', filename: 'scores.csv',
      raw: `id,level_index,score\n${chart.id},3,1000000` })).ok).toBe(true);
    expect((await action(local, { type: 'aliases', id: chart.id, aliases: ['个人别名'] })).ok).toBe(true);
    expect((await action(local, { type: 'export-nickname', nickname: '手机玩家' })).ok).toBe(true);

    const relaunched = createIosApiFetch(phone.bridge);
    const saved = await workspace(relaunched);
    expect(saved).toMatchObject({ revision: 3, exportNickname: '手机玩家', state: {
      scores: { [chartId]: { score: 1_000_000, source: 'lxns' } },
      nicknameOverrides: { [chart.id]: ['个人别名'] },
    } });

    expect((await action(relaunched, { type: 'clear' })).ok).toBe(true);
    expect((await workspace(relaunched)).state.scores).toEqual({});
    expect((await action(relaunched, { type: 'backup', mode: 'replace', raw: JSON.stringify({
      schemaVersion: 2, scores: Object.values(saved.state.scores), nicknameOverrides: saved.state.nicknameOverrides,
    }) })).ok).toBe(true);
    expect((await workspace(local)).state).toEqual(saved.state);
  });

  it('merges a delayed sync into the latest local data and keeps tokens out of persisted JSON', async () => {
    const phone = createTestPhone();
    const local = createIosApiFetch(phone.bridge);
    const client = createSyncClient(local);
    await expect(client.bind('working-token')).resolves.toMatchObject({ bound: true, identity: { id: '123', label: '测试玩家' } });
    phone.setPlayerName('落雪新昵称');
    let finishSync!: () => void;
    let startedSync!: () => void;
    const gate = new Promise<void>(resolve => { finishSync = resolve; });
    const started = new Promise<void>(resolve => { startedSync = resolve; });
    phone.setScores(async () => {
      startedSync();
      await gate;
      return [{ id: Number(chart.id), level_index: 3, score: 995_000, full_combo: 'alljustice' }];
    });
    const syncing = client.sync();
    await started;
    expect((await action(local, { type: 'manual', key: chartId, score: '1000000' })).ok).toBe(true);
    finishSync();
    const result = await syncing;
    expect(result.connection.identity).toEqual({ id: '123', label: '落雪新昵称' });
    expect(result.workspace?.state.scores[chartId]).toMatchObject({ score: 1_000_000, combo: 'aj', source: 'manual' });
    expect(phone.requests).toEqual([
      { scores: false, token: 'working-token' }, { scores: false }, { scores: true },
    ]);
    expect(JSON.stringify([...phone.stored])).not.toContain('working-token');
    const reopened = createSyncClient(createIosApiFetch(phone.bridge));
    await expect(reopened.list()).resolves.toMatchObject([{ status: 'ready', identity: { id: '123', label: '落雪新昵称' } }]);
    await expect(reopened.unbind()).resolves.toMatchObject({ status: 'unbound' });
  });

  it('accepts a first manual entry and rejects concurrent overwrites and individual deletion', async () => {
    const phone = createTestPhone();
    const local = createIosApiFetch(phone.bridge);
    const [entered, overwrite] = await Promise.all([
      action(local, { type: 'manual', key: chartId, score: '1000000' }),
      action(local, { type: 'manual', key: chartId, score: '1005000' }),
    ]);
    expect(entered.status).toBe(200);
    expect(overwrite.status).toBe(400);
    expect(await overwrite.json()).toMatchObject({ code: 'INVALID_REQUEST', error: '该谱面已有成绩' });
    expect((await action(local, { type: 'delete', key: chartId })).status).toBe(400);
    expect(await workspace(createIosApiFetch(phone.bridge))).toEqual({
      state: (await entered.json()).state, revision: 1, legacyMigrated: false, exportNickname: '',
    });
  });

  it('returns actionable errors and preserves the current scores if import or persistence fails', async () => {
    const phone = createTestPhone();
    const local = createIosApiFetch(phone.bridge);
    const client = createSyncClient(local);
    await expect(client.bind('expired')).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    expect((await action(local, { type: 'manual', key: chartId, score: '1000000' })).ok).toBe(true);
    const invalid = await action(local, { type: 'import', source: 'lxns', filename: 'scores.csv', raw: 'broken' });
    expect(invalid.status).toBe(400);
    phone.rejectWrites();
    expect((await action(local, { type: 'clear' })).status).toBe(500);
    expect((await workspace(local)).state.scores[chartId].score).toBe(1_000_000);
  });
});
