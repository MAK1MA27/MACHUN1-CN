import { describe, expect, it, vi } from "vitest";
import { catalog } from "../src/core/catalog";
import { DIFFICULTIES } from "../src/types";
import { SourceManager } from "./manager";
import { LxnsProvider } from "./providers/lxns";
import type { SavedSource, SourceStore } from "./store";

function setup() {
  let saved: SavedSource = { binding: null, lastAttemptAt: null, lastSuccessAt: null };
  const store: SourceStore = {
    initialize: async () => {},
    load: async () => structuredClone(saved),
    save: async (_source, next) => { saved = structuredClone(next); },
  };
  const fetcher = vi.fn<typeof fetch>();
  const manager = new SourceManager({ store, lxns: new LxnsProvider(fetcher) });
  return { manager, store, fetcher };
}

function reply(data: unknown) {
  return Response.json({ success: true, data });
}

describe("local LXNS manager", () => {
  it("keeps the token local, persists renamed player details on sync, and clears the binding on unbind", async () => {
    const { manager, store, fetcher } = setup();
    await manager.initialize();
    await expect(manager.sync()).rejects.toMatchObject({ code: "NOT_BOUND" });
    const identity = { friend_code: 1234, name: "测试玩家" };
    fetcher.mockResolvedValueOnce(reply(identity));
    const binding = await manager.bind("  fake-token  ");
    expect(binding).toMatchObject({ source: "lxns", status: "ready", identity: { id: "1234", label: "测试玩家" } });
    expect(JSON.stringify(binding)).not.toContain("fake-token");
    expect((await store.load("lxns")).binding?.token).toBe("fake-token");
    const chart = catalog[0];
    fetcher.mockResolvedValueOnce(reply({ ...identity, name: "落雪新昵称" })).mockResolvedValueOnce(reply([{
      id: chart.id, level_index: DIFFICULTIES.indexOf(chart.difficulty), score: 1_000_000,
    }]));
    const result = await manager.sync();
    expect(result.records).toMatchObject([{ id: chart.id, difficulty: chart.difficulty, score: 1_000_000, source: "lxns" }]);
    expect(result.connection).toMatchObject({ status: "ready", identity: { id: "1234", label: "落雪新昵称" },
      lastAttemptAt: expect.any(String), lastSuccessAt: expect.any(String) });
    expect(fetcher.mock.calls[2]).toEqual([
      expect.stringMatching(/\/scores$/),
      expect.objectContaining({ headers: { Accept: "application/json", "X-User-Token": "fake-token" } }),
    ]);
    expect(JSON.stringify(result)).not.toContain("fake-token");
    await manager.close();
    const restarted = new SourceManager({ store });
    await restarted.initialize();
    expect(restarted.connections()).toMatchObject([{ bound: true, identity: { id: "1234", label: "落雪新昵称" } }]);
    await expect(restarted.unbind()).resolves.toMatchObject({ status: "unbound", bound: false, identity: null, lastSuccessAt: null });
    expect((await store.load("lxns")).binding).toBeNull();
  });

  it("serializes binding against sync and unbind and waits for the operation on shutdown", async () => {
    const { manager, fetcher } = setup();
    await manager.initialize();
    let release!: (response: Response) => void;
    fetcher.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const binding = manager.bind("fake-token");
    expect(manager.connections()).toMatchObject([{ status: "binding" }]);
    await expect(manager.unbind()).rejects.toMatchObject({ code: "BUSY" });
    await expect(manager.sync()).rejects.toMatchObject({ code: "BUSY" });
    const shutdown = manager.close();
    release(reply({ friend_code: 1234 }));
    await expect(binding).resolves.toMatchObject({ status: "ready" });
    await shutdown;
    await expect(manager.unbind()).rejects.toMatchObject({ code: "SHUTTING_DOWN" });
  });

  it("keeps the existing binding when the token cannot be replaced or used to sync", async () => {
    const { manager, store, fetcher } = setup();
    await manager.initialize();
    fetcher.mockResolvedValueOnce(reply({ friend_code: 1234, name: "原昵称" }));
    await manager.bind("original-token");
    fetcher.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(manager.bind("invalid-token")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    expect((await store.load("lxns")).binding?.token).toBe("original-token");
    fetcher.mockResolvedValueOnce(reply({ friend_code: 5678, name: "另一个账号" }));
    await expect(manager.sync()).rejects.toMatchObject({ code: "IDENTITY_CHANGED" });
    expect(manager.connections()).toMatchObject([{ status: "auth_required", bound: true, lastSuccessAt: null,
      identity: { id: "1234", label: "原昵称" } }]);
    expect((await store.load("lxns")).binding?.identity).toEqual({ id: "1234", label: "原昵称" });
  });
});
