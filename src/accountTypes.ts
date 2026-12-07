import type { LocalState, CatalogChart } from './types';
import type { SourceImportReport } from './core/sources';
import type { SongChartDetail } from './core/songDetails';

export interface CatalogSnapshot { date: string; version: string; charts: CatalogChart[]; details: SongChartDetail[] }
export interface WorkspaceSnapshot { state: LocalState; revision: number; legacyMigrated: boolean; exportNickname: string }
export type WorkspaceAction =
  | { type: 'manual'; key: string; score: string }
  | { type: 'clear' }
  | { type: 'export-nickname'; nickname: string }
  | { type: 'aliases'; id: string; aliases: string[] }
  | { type: 'import'; source: string; raw: string; filename: string }
  | { type: 'backup'; raw: string; mode: 'merge' | 'replace' };
export interface WorkspaceResult extends WorkspaceSnapshot { notice?: string; report?: SourceImportReport }
