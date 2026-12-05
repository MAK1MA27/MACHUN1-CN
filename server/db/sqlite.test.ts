import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chartKey } from '../../src/core/b30';
import { catalog, catalogByKey } from '../../src/core/catalog';
import { calculateChartRating } from '../../src/core/rating';
import { createFullBackup } from '../../src/core/backup';
import type { LocalState, SingleRating } from '../../src/types';
import { SourceStore, type SavedSource } from '../store';
import { WorkspaceRepository } from '../workspace';
import { openLocalDatabase } from './sqlite';
import { SqliteSourceStore } from './sqliteSourceStore';

const directories: string[] = [];
const connections: ReturnType<typeof openLocalDatabase>[] = [];

afterEach(async () => {
  for (const connection of connections.splice(0)) if (connection.db.isOpen) connection.close();
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

function open(directory: string) {
  const connection = openLocalDatabase(directory);
  connections.push(connection);
  return connection;
}

async function setup() {
  const directory = await mkdtemp(join(tmpdir(), 'machun-sqlite-'));
  directories.push(directory);
  return { directory, ...open(directory) };
}

describe('local SQLite workspace', () => {
  const chart = catalog.find(item => item.difficulty === 'MAS' && item.constant !== null && item.constant >= 13)!;
  const key = chartKey(chart);

  it('persists revisions, scores, aliases and export nickname after closing and reopening', async () => {
    const { directory, db, close, path } = await setup();
    const workspace = new WorkspaceRepository(db);
    await expect(workspace.get()).resolves.toMatchObject({ revision: 0, exportNickname: '' });
    await workspace.action({ type: 'manual', key, score: '1005000' });
    await workspace.action({ type: 'aliases', id: chart.id, aliases: ['  ｐｃ  ', 'PC'] });
    await workspace.action({ type: 'export-nickname', nickname: '  Local Player  ' });
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    close();

    const restored = await new WorkspaceRepository(open(directory).db).get();
    expect(restored).toMatchObject({
      revision: 3,
      exportNickname: 'Local Player',
      state: {
        scores: { [key]: { score: 1005000, source: 'manual', rating: calculateChartRating(1005000, chart.constant) } },
        nicknameOverrides: { [chart.id]: ['pc'] },
      },
    });
  });

  it('upgrades a v1 database, preserving workspace and source data, then saves BAS and ADV scores', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'machun-sqlite-v1-'));
    directories.push(directory);
    const timestamp = '2026-10-04T12:00:00.000Z';
    const sourceState: SavedSource = {
      binding: { profile: 'rin-01234567-89ab-cdef-0123-456789abcdef', identity: { id: 'migration-test', label: '测试账号' } },
      lastAttemptAt: timestamp,
      lastSuccessAt: timestamp,
    };
    const legacy = new DatabaseSync(join(directory, 'machun1.sqlite'));
    try {
      legacy.exec(`
        CREATE TABLE workspace (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          revision INTEGER NOT NULL DEFAULT 0,
          legacy_migrated INTEGER NOT NULL DEFAULT 0,
          sources_migrated INTEGER NOT NULL DEFAULT 0,
          export_nickname TEXT NOT NULL DEFAULT ''
        ) STRICT;
        INSERT INTO workspace VALUES (1, 8, 1, 1, 'Old Player');
        CREATE TABLE scores (
          song_id TEXT NOT NULL, difficulty TEXT NOT NULL CHECK (difficulty IN ('EXP', 'MAS', 'ULT')),
          score INTEGER NOT NULL, source TEXT NOT NULL, combo TEXT, full_chain TEXT, clear_status TEXT,
          updated_at TEXT NOT NULL, PRIMARY KEY (song_id, difficulty)
        ) STRICT;
        CREATE TABLE personal_aliases (
          song_id TEXT PRIMARY KEY, aliases TEXT NOT NULL CHECK (json_valid(aliases))
        ) STRICT;
        CREATE TABLE source_states (
          source TEXT PRIMARY KEY CHECK (source IN ('rin', 'munet', 'otogame', 'lxns')),
          state TEXT NOT NULL CHECK (json_valid(state))
        ) STRICT;
        PRAGMA user_version = 1;
      `);
      legacy.prepare("INSERT INTO scores VALUES (?, ?, 1005000, 'rin', 'aj', 'gold', 'hard', ?)")
        .run(chart.id, chart.difficulty, timestamp);
      legacy.prepare('INSERT INTO personal_aliases VALUES (?, ?)').run(chart.id, '["Legacy Alias"]');
      legacy.prepare("INSERT INTO source_states VALUES ('rin', ?)").run(JSON.stringify(sourceState));
    } finally {
      legacy.close();
    }

    const { db, close } = open(directory);
    const workspace = new WorkspaceRepository(db);
    const sources = new SqliteSourceStore(db, directory);
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(2);
    expect(() => db.prepare("UPDATE scores SET difficulty = 'WE'").run()).toThrow('CHECK constraint');
    await expect(sources.load('rin')).resolves.toEqual(sourceState);
    await expect(workspace.get()).resolves.toMatchObject({
      revision: 8, legacyMigrated: true, exportNickname: 'Old Player',
      state: {
        scores: { [key]: { score: 1_005_000, source: 'rin', combo: 'aj', fullChain: 'gold', clear: 'hard', updatedAt: timestamp } },
        nicknameOverrides: { [chart.id]: ['Legacy Alias'] },
      },
    });

    const basic = catalog.find(item => item.difficulty === 'BAS' && item.constant !== null);
    if (!basic) throw new Error('The bundled catalog needs a BASIC chart with a confirmed constant for this test');
    const basicKey = chartKey(basic);
    catalogByKey.set(basicKey, { ...basic, constant: null });
    onTestFinished(() => { catalogByKey.set(basicKey, basic); });
    const advance = catalog.find(item => item.id === basic.id && item.difficulty === 'ADV');
    if (!advance) throw new Error('The bundled song is missing its ADVANCE chart');
    const imported = await workspace.action({
      type: 'import', source: 'lxns', filename: 'scores.csv',
      raw: `id,level_index,score,combo\n${basic.id},0,1005000,aj\n${advance.id},1,1002000,fc`,
    });
    expect(imported.report).toMatchObject({ importedScores: 2, invalidEntries: 0, unknownCharts: 0 });
    const manual = await workspace.action({ type: 'manual', key: chartKey(basic), score: '1003000' });
    expect(manual.state.scores[chartKey(basic)]).toMatchObject({
      score: 1_003_000, combo: 'aj', constant: null, rating: null, source: 'manual',
    });
    const synced = await workspace.mergeSync({
      source: 'rin',
      records: [{
        id: basic.id, title: basic.title, difficulty: 'BAS', constant: null, rating: null,
        score: 1_007_500, updatedAt: timestamp, source: 'rin',
      }],
      report: { parsedScores: 1, importedScores: 1, updatedScores: 0, skippedScores: 0, unknownCharts: 0, invalidEntries: 0 },
      connection: { source: 'rin', status: 'ready', bound: true, identity: null, lastAttemptAt: timestamp, lastSuccessAt: timestamp, error: null },
    });
    expect(synced.report?.updatedScores).toBe(1);
    expect(synced.state.scores[chartKey(basic)]).toMatchObject({ score: 1_007_500, combo: 'aj', rating: null, source: 'rin' });
    expect(synced.state.scores[chartKey(advance)]).toMatchObject({ score: 1_002_000, combo: 'fc', source: 'lxns' });
    const beforeRestart = await workspace.get();
    expect(beforeRestart.revision).toBe(11);
    close();

    catalogByKey.set(basicKey, basic);
    const restored = open(directory);
    await expect(new WorkspaceRepository(restored.db).get()).resolves.toEqual({
      ...beforeRestart,
      state: { ...beforeRestart.state, scores: {
        ...beforeRestart.state.scores,
        [basicKey]: { ...beforeRestart.state.scores[basicKey], constant: basic.constant, rating: calculateChartRating(1_007_500, basic.constant) },
      } },
    });
    await expect(new SqliteSourceStore(restored.db, directory).load('rin')).resolves.toEqual(sourceState);
  });

  it('restores a backup with scores for the entire bundled catalog within the import limits', async () => {
    const { db } = await setup();
    const workspace = new WorkspaceRepository(db);
    const score = 1_007_500;
    const timestamp = '2026-10-04T12:00:00.000Z';
    const scores = Object.fromEntries(catalog.map(item => [chartKey(item), {
      id: item.id, title: item.title, difficulty: item.difficulty, constant: item.constant,
      score, rating: calculateChartRating(score, item.constant), source: 'rin', updatedAt: timestamp,
      combo: 'aj', fullChain: 'gold', clear: 'hard',
    } satisfies SingleRating]));
    const state: LocalState = { schemaVersion: 2, scores, nicknameOverrides: { [chart.id]: ['全难度备份'] } };
    const raw = JSON.stringify(createFullBackup(state, 'test-fulldifficulty'), null, 2);
    expect(Buffer.byteLength(raw)).toBeLessThan(10 * 1024 * 1024);
    expect(Buffer.byteLength(JSON.stringify({ type: 'backup', raw, mode: 'replace' }))).toBeLessThan(22 * 1024 * 1024);

    const restored = await workspace.action({ type: 'backup', raw, mode: 'replace' });
    expect(restored.state).toEqual(state);
    expect((await workspace.get()).state).toEqual(state);
  });

  it('rolls back destructive replacements and retains all achievement fields', async () => {
    const { db } = await setup();
    const workspace = new WorkspaceRepository(db);
    const raw = JSON.stringify({
      schemaVersion: 2,
      scores: [{ id: chart.id, difficulty: chart.difficulty, score: 1005000, source: 'rin', combo: 'aj', fullChain: 'gold', clear: 'hard' }],
      nicknameOverrides: { [chart.id]: ['saved alias'] },
    });
    await workspace.action({ type: 'backup', raw, mode: 'replace' });
    const before = await workspace.get();
    expect(before.state.scores[key]).toMatchObject({ combo: 'aj', fullChain: 'gold', clear: 'hard' });

    db.exec(`CREATE TEMP TRIGGER reject_revision BEFORE UPDATE ON workspace
      BEGIN SELECT RAISE(ABORT, 'forced failure after data deletion'); END;`);
    await expect(workspace.action({ type: 'clear' })).rejects.toMatchObject({ code: 'DATABASE_UNAVAILABLE' });
    expect(await workspace.get()).toEqual(before);
    db.exec('DROP TRIGGER reject_revision');

    const replacement = createFullBackup({ schemaVersion: 2, scores: {}, nicknameOverrides: {} }, 'test');
    await workspace.action({ type: 'backup', raw: JSON.stringify(replacement), mode: 'replace' });
    await expect(workspace.get()).resolves.toMatchObject({ state: { scores: {}, nicknameOverrides: {} }, revision: 2 });
  });

  it('imports browser records once without discarding current local changes', async () => {
    const { db } = await setup();
    const workspace = new WorkspaceRepository(db);
    await workspace.action({ type: 'manual', key, score: '1005000' });
    const current = await workspace.get();
    const legacy = structuredClone(current.state);
    legacy.scores[key].score = 1001000;
    const migrated = await workspace.migrate({ state: legacy });
    expect(migrated).toMatchObject({ revision: 2, legacyMigrated: true, state: { scores: { [key]: { score: 1005000 } } } });
    await workspace.action({ type: 'delete', key });
    const repeated = await workspace.migrate({ state: legacy });
    expect(repeated.revision).toBe(3);
    expect(repeated.state.scores).toEqual({});
  });

  it('merges sync results into the latest scores across database connections', async () => {
    const { directory, db } = await setup();
    const workspace = new WorkspaceRepository(db);
    const second = new WorkspaceRepository(open(directory).db);
    const otherChart = catalog.find(item => chartKey(item) !== key)!;
    const otherKey = chartKey(otherChart);
    const timestamp = '2026-10-04T12:00:00.000Z';
    await workspace.action({ type: 'manual', key, score: '1005000' });
    const merged = await second.mergeSync({
      source: 'rin',
      records: [chart, otherChart].map(item => ({
        id: item.id, title: item.title, difficulty: item.difficulty, constant: item.constant,
        score: 1003000, rating: calculateChartRating(1003000, item.constant), source: 'rin', updatedAt: timestamp,
      })),
      report: { parsedScores: 2, importedScores: 2, updatedScores: 0, skippedScores: 0, unknownCharts: 0, invalidEntries: 0 },
      connection: { source: 'rin', status: 'ready', bound: true, identity: null, lastAttemptAt: timestamp, lastSuccessAt: timestamp, error: null },
    });

    expect(merged).toMatchObject({ revision: 2, report: { importedScores: 1, skippedScores: 1 } });
    expect((await workspace.get()).state.scores).toMatchObject({
      [key]: { score: 1005000, source: 'manual' },
      [otherKey]: { score: 1003000, source: 'rin' },
    });
  });
});

describe('local SQLite source state', () => {
  it('moves legacy binding state into SQLite once while continuing to use the existing profile', async () => {
    const { directory, db, close } = await setup();
    const legacy = new SourceStore(directory);
    await legacy.initialize();
    const profile = await legacy.newProfile('otogame');
    const sessionFile = join(legacy.profilePath(profile), 'existing-session');
    await writeFile(sessionFile, 'session files remain in place');
    const identity = { id: 'synthetic-account', label: '测试账号', cardId: 'synthetic-card' };
    const state: SavedSource = {
      binding: { identity, profile },
      lastAttemptAt: '2026-10-04T12:00:00.000Z',
      lastSuccessAt: '2026-10-04T12:01:00.000Z',
      otogameCache: {
        identity,
        records: [],
        checkpoint: { timestamp: 1791111111000, boundaryKeys: ['ab'.repeat(32)] },
      },
    };
    await legacy.save('otogame', state);

    const store = new SqliteSourceStore(db, directory);
    await store.initialize();
    expect(store.profilePath(profile)).toBe(legacy.profilePath(profile));
    expect(await readFile(join(store.profilePath(profile), 'existing-session'), 'utf8')).toBe('session files remain in place');
    expect(await store.load('otogame')).toEqual(state);

    const unbound = { binding: null, lastAttemptAt: null, lastSuccessAt: null };
    await store.save('otogame', unbound);
    close();

    const restored = new SqliteSourceStore(open(directory).db, directory);
    await restored.initialize();
    expect(await restored.load('otogame')).toEqual(unbound);
    expect(await legacy.load('otogame')).toEqual(state);
  });

  it('keeps source migration retryable when an older binding file cannot be read', async () => {
    const { directory, db } = await setup();
    const store = new SqliteSourceStore(db, directory);
    await writeFile(join(directory, 'rin.json'), 'invalid data');
    await expect(store.initialize()).rejects.toMatchObject({ code: 'STORAGE_ERROR' });
    expect(db.prepare('SELECT COUNT(*) AS count FROM source_states').get()?.count).toBe(0);

    await rm(join(directory, 'rin.json'));
    await store.initialize();
    expect(await store.load('rin')).toMatchObject({ binding: null });
  });
});
