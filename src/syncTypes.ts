import type { WorkspaceSnapshot } from "./accountTypes";
import type { SingleRating } from "./types";
import type { ExternalScoreSource, SourceImportReport } from "./core/sources";

export const SYNC_SOURCE = "lxns";
export type ConnectionStatus = "unbound" | "binding" | "ready" | "syncing" | "auth_required" | "error";

export interface SourceIdentity {
  id: string;
  label: string;
  cardId?: string;
}

export interface SourceConnection {
  source: ExternalScoreSource;
  status: ConnectionStatus;
  bound: boolean;
  identity: SourceIdentity | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  error: string | null;
}

export interface SyncResult {
  workspace?: WorkspaceSnapshot;
  source: ExternalScoreSource;
  records: SingleRating[];
  report: SourceImportReport;
  connection: SourceConnection;
}

export interface ApiError {
  error: string;
  code: string;
}
