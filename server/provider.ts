import type { SourceIdentity } from "../src/syncTypes";

export class SyncError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 502) {
    super(message);
    this.name = "SyncError";
  }
}

export function requireIdentity(actual: SourceIdentity, expected: SourceIdentity): void {
  if (actual.id !== expected.id || actual.cardId !== expected.cardId) {
    throw new SyncError("IDENTITY_CHANGED", "登录账号或绑定卡已变化，请重新绑定后同步。", 409);
  }
}
