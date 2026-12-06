import type { LocalState } from '../types';
import { importBackup } from './backup';
import { catalogByKey } from './catalog';
import { importSourceFile, type SourceImportReport } from './sources';
import { EMPTY_STATE, enterManualScore, parseLocalState } from './storage';
import { SYNC_SOURCE } from '../syncTypes';

export type WorkspaceMutation = { state: LocalState; notice?: string; report?: SourceImportReport; exportNickname?: string };

function invalid(message = '工作区请求格式无效。'): never { throw new Error(message); }

function validImportSize(input: unknown): input is string {
  return typeof input === 'string' && new TextEncoder().encode(input).byteLength <= 10 * 1024 * 1024;
}

export function validateWorkspaceAction(input: Record<string, unknown>): void {
  if (input.type === 'import' && (input.source !== SYNC_SOURCE || Object.keys(input).some(key => !['type', 'source', 'raw', 'filename'].includes(key)))) invalid();
}

/** The caller provides a disposable state snapshot and persists only a successful result. */
export function applyWorkspaceAction(state: LocalState, input: Record<string, unknown>): WorkspaceMutation {
  switch (input.type) {
    case 'manual': {
      if (typeof input.key !== 'string' || typeof input.score !== 'string') invalid();
      const chart = catalogByKey.get(input.key);
      if (!chart) invalid('谱面不在当前曲库中。');
      return { state: enterManualScore(state, chart, input.score), notice: '分数已保存，来源标记为神秘游客。' };
    }
    case 'delete': {
      if (typeof input.key !== 'string') invalid();
      delete state.scores[input.key];
      return { state, notice: '成绩已删除。' };
    }
    case 'clear': return { state: structuredClone(EMPTY_STATE), notice: '本地成绩和个人别名已清空。' };
    case 'export-nickname': {
      if (typeof input.nickname !== 'string') invalid('导出昵称格式无效。');
      const nickname = input.nickname.trim();
      if (Array.from(nickname).length > 32 || /[\u0000-\u001f\u007f]/u.test(nickname)) invalid('导出昵称最多 32 个字符，且不能包含换行或控制字符。');
      return { state, exportNickname: nickname, notice: '导出昵称已保存。' };
    }
    case 'aliases': {
      if (typeof input.id !== 'string' || ![...catalogByKey.values()].some(chart => chart.id === input.id) || !Array.isArray(input.aliases) || input.aliases.length > 128 || input.aliases.some(alias => typeof alias !== 'string' || alias.length > 128)) invalid();
      const seen = new Set<string>();
      const aliases = (input.aliases as string[]).map(alias => alias.normalize('NFKC').trim()).filter(alias => {
        const key = alias.toLocaleLowerCase('zh-CN');
        if (!alias || seen.has(key)) return false;
        seen.add(key); return true;
      });
      if (aliases.length) state.nicknameOverrides[input.id] = aliases; else delete state.nicknameOverrides[input.id];
      return { state, notice: '个人别名已保存。' };
    }
    case 'import': {
      if (input.source !== SYNC_SOURCE || !validImportSize(input.raw) || typeof input.filename !== 'string' || input.filename.length > 512) invalid();
      const result = importSourceFile(input.raw, input.source, state, catalogByKey, input.filename);
      return { state: result.state, report: result.report, notice: `导入完成：新增 ${result.report.importedScores}，更新 ${result.report.updatedScores}，跳过 ${result.report.skippedScores + result.report.invalidEntries + result.report.unknownCharts}。` };
    }
    case 'backup': {
      if (!validImportSize(input.raw) || (input.mode !== 'merge' && input.mode !== 'replace')) invalid();
      const result = importBackup(input.raw, state, catalogByKey, input.mode);
      return { state: result.state, notice: `备份导入完成：成绩 ${result.report.importedScores}，别名 ${result.report.importedAliases}，跳过 ${result.report.skippedScores}。` };
    }
    default: invalid();
  }
}

export function parseLegacyWorkspace(input: Record<string, unknown>): LocalState {
  try { return parseLocalState(JSON.stringify(input.state)); } catch { invalid('旧浏览器数据无效，原数据未删除。'); }
}

export function mergeLegacyWorkspace(state: LocalState, legacy: LocalState): WorkspaceMutation {
  const backup = { ...legacy, scores: Object.values(legacy.scores) };
  const result = importBackup(JSON.stringify(backup), state, catalogByKey, 'merge');
  return { state: result.state, notice: `旧数据迁移完成：成绩 ${result.report.importedScores}，个人别名 ${result.report.importedAliases}，跳过 ${result.report.skippedScores}；浏览器原副本保留。` };
}
