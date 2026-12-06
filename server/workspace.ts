import type { DatabaseSync } from 'node:sqlite';
import { localTransaction } from './db/sqlite';
import { catalogByKey } from '../src/core/catalog';
import { calculateChartRating } from '../src/core/rating';
import { chartKey } from '../src/core/b30';
import { EMPTY_STATE } from '../src/core/storage';
import { applyWorkspaceAction, mergeLegacyWorkspace, parseLegacyWorkspace, validateWorkspaceAction, type WorkspaceMutation } from '../src/core/workspaceActions';
import { mergeSyncResult } from '../src/core/sync';
import type { SyncResult } from '../src/syncTypes';
import type { LocalState, SingleRating } from '../src/types';
import type { WorkspaceSnapshot, WorkspaceResult } from '../src/accountTypes';
import { SyncError } from './provider';

type ScoreRow = {
  song_id: SingleRating['id'];
  difficulty: SingleRating['difficulty'];
  score: SingleRating['score'];
  source: SingleRating['source'];
  combo: SingleRating['combo'] | null;
  full_chain: SingleRating['fullChain'] | null;
  clear_status: SingleRating['clear'] | null;
  updated_at: SingleRating['updatedAt'];
};
type WorkspaceRow = { revision: number; legacy_migrated: number; export_nickname: string };

function invalid(message = '工作区请求格式无效。'): never { throw new SyncError('INVALID_REQUEST', message, 400); }

export class WorkspaceRepository {
  constructor(private readonly db: DatabaseSync) {}

  private metadata(): WorkspaceRow {
    return this.db.prepare('SELECT revision, legacy_migrated, export_nickname FROM workspace WHERE id = 1').get() as WorkspaceRow;
  }

  private read(): LocalState {
    const state = structuredClone(EMPTY_STATE);
    const scores = this.db.prepare('SELECT song_id, difficulty, score, source, combo, full_chain, clear_status, updated_at FROM scores').all() as ScoreRow[];
    for (const row of scores) {
      const chart = catalogByKey.get(`${row.song_id}:${row.difficulty}`);
      if (!chart) continue;
      state.scores[chartKey(chart)] = {
        id: chart.id, title: chart.title, difficulty: chart.difficulty, constant: chart.constant,
        score: row.score, rating: calculateChartRating(row.score, chart.constant), source: row.source, updatedAt: row.updated_at,
        ...(row.combo ? { combo: row.combo } : {}), ...(row.full_chain ? { fullChain: row.full_chain } : {}), ...(row.clear_status ? { clear: row.clear_status } : {}),
      };
    }
    const aliases = this.db.prepare('SELECT song_id, aliases FROM personal_aliases').all() as { song_id: string; aliases: string }[];
    for (const row of aliases) state.nicknameOverrides[row.song_id] = JSON.parse(row.aliases);
    return state;
  }

  private write(before: LocalState, after: LocalState): void {
    const deleteScore = this.db.prepare('DELETE FROM scores WHERE song_id = ? AND difficulty = ?');
    for (const [key, previous] of Object.entries(before.scores)) {
      if (!after.scores[key]) deleteScore.run(previous.id, previous.difficulty);
    }
    const saveScore = this.db.prepare(`
      INSERT INTO scores (song_id, difficulty, score, source, combo, full_chain, clear_status, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(song_id, difficulty) DO UPDATE SET
        score = excluded.score, source = excluded.source, combo = excluded.combo,
        full_chain = excluded.full_chain, clear_status = excluded.clear_status, updated_at = excluded.updated_at
    `);
    for (const [key, record] of Object.entries(after.scores)) {
      if (JSON.stringify(record) === JSON.stringify(before.scores[key])) continue;
      saveScore.run(record.id, record.difficulty, record.score, record.source, record.combo ?? null, record.fullChain ?? null, record.clear ?? null, record.updatedAt);
    }
    const deleteAliases = this.db.prepare('DELETE FROM personal_aliases WHERE song_id = ?');
    for (const id of Object.keys(before.nicknameOverrides)) {
      if (!after.nicknameOverrides[id]) deleteAliases.run(id);
    }
    const saveAliases = this.db.prepare(`
      INSERT INTO personal_aliases (song_id, aliases) VALUES (?, ?)
      ON CONFLICT(song_id) DO UPDATE SET aliases = excluded.aliases
    `);
    for (const [songId, aliases] of Object.entries(after.nicknameOverrides)) {
      if (JSON.stringify(aliases) === JSON.stringify(before.nicknameOverrides[songId])) continue;
      saveAliases.run(songId, JSON.stringify(aliases));
    }
  }

  async get(): Promise<WorkspaceSnapshot> {
    return localTransaction(this.db, () => {
      const row = this.metadata();
      return { state: this.read(), revision: row.revision, legacyMigrated: Boolean(row.legacy_migrated), exportNickname: row.export_nickname };
    });
  }

  private async change(apply: (state: LocalState) => WorkspaceMutation, migrate = false, replace = false): Promise<WorkspaceResult> {
    return localTransaction(this.db, () => {
      const row = this.metadata();
      const before = this.read();
      if (migrate && row.legacy_migrated) return { state: before, revision: row.revision, legacyMigrated: true, exportNickname: row.export_nickname, notice: '旧浏览器数据已经迁移，未重复导入。' };
      let result: ReturnType<typeof apply>;
      try { result = apply(structuredClone(before)); } catch (error) {
        if (error instanceof SyncError) throw error;
        invalid(error instanceof Error ? error.message : undefined);
      }
      if (replace) this.db.exec('DELETE FROM scores; DELETE FROM personal_aliases;');
      this.write(replace ? EMPTY_STATE : before, result.state);
      const revision = row.revision + 1;
      const exportNickname = result.exportNickname ?? row.export_nickname;
      const legacyMigrated = migrate || Boolean(row.legacy_migrated);
      this.db.prepare('UPDATE workspace SET revision = ?, export_nickname = ?, legacy_migrated = ? WHERE id = 1')
        .run(revision, exportNickname, Number(legacyMigrated));
      return { ...result, revision, legacyMigrated, exportNickname };
    });
  }

  async action(input: Record<string, unknown>): Promise<WorkspaceResult> {
    try { validateWorkspaceAction(input); } catch (error) {
      invalid(error instanceof Error ? error.message : undefined);
    }
    return this.change(state => applyWorkspaceAction(state, input), false, input.type === 'clear' || (input.type === 'backup' && input.mode === 'replace'));
  }
  async migrate(input: Record<string, unknown>): Promise<WorkspaceResult> {
    let legacy: LocalState;
    try { legacy = parseLegacyWorkspace(input); } catch (error) {
      invalid(error instanceof Error ? error.message : undefined);
    }
    return this.change(state => mergeLegacyWorkspace(state, legacy), true);
  }
  async mergeSync(result: SyncResult): Promise<WorkspaceResult> {
    return this.change(state => mergeSyncResult(state, result));
  }
}
