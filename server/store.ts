import { chmod, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { SYNC_SOURCE, SourceIdentity } from "../src/syncTypes";
import { SyncError } from "./provider";

export interface SavedSource {
  binding: { identity: SourceIdentity; token: string } | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
}

export interface SourceStore {
  initialize(): Promise<void>;
  load(source: typeof SYNC_SOURCE): Promise<SavedSource>;
  save(source: typeof SYNC_SOURCE, value: SavedSource): Promise<void>;
}

export function validateSavedSource(raw: unknown): SavedSource {
  if (!raw || typeof raw !== "object") throw new Error("invalid");
  const value = raw as SavedSource;
  if (value.binding !== null) {
    const binding = value.binding;
    if (!binding || typeof binding !== "object" || !binding.identity
      || typeof binding.identity.id !== "string" || typeof binding.identity.label !== "string"
      || typeof binding.token !== "string" || !binding.token) throw new Error("invalid");
  }
  for (const date of [value.lastAttemptAt, value.lastSuccessAt]) {
    if (date !== null && (typeof date !== "string" || !Number.isFinite(Date.parse(date)))) throw new Error("invalid");
  }
  return value;
}

export async function loadLegacyLxnsBinding(directory: string): Promise<SavedSource> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  try {
    return validateSavedSource(JSON.parse(await readFile(join(directory, "lxns.json"), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { binding: null, lastAttemptAt: null, lastSuccessAt: null };
    }
    throw new SyncError("STORAGE_ERROR", "落雪的本地绑定文件无法读取，请检查本地数据目录。", 500);
  }
}
