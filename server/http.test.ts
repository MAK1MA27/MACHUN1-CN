import { afterEach, describe, expect, it, vi } from "vitest";
import { request as httpRequest, type Server } from "node:http";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createAppServer, type HttpManager, type HttpOptions } from "./http";
import { SyncError } from "./provider";
import { loadLocalCatalog, openLocalDatabase } from "./db/sqlite";
import { WorkspaceRepository } from "./workspace";
import type { SourceConnection, SyncResult } from "../src/syncTypes";
import { CoverCache } from "./coverCache";

const servers: Server[] = [];
const directories: string[] = [];
const databases: ReturnType<typeof openLocalDatabase>[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  })));
  for (const database of databases.splice(0)) database.close();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function setup(options: Partial<HttpOptions> = {}) {
  const connection: SourceConnection = { source: "lxns", status: "ready", bound: true, identity: { id: "1", label: "玩家" }, lastAttemptAt: null, lastSuccessAt: null, error: null };
  const manager: HttpManager = {
    connections: vi.fn(() => [connection]), bind: vi.fn(async () => connection), unbind: vi.fn(async () => connection),
    sync: vi.fn(async (): Promise<SyncResult> => ({ source: "lxns", records: [], report: { parsedScores: 0, importedScores: 0, updatedScores: 0, skippedScores: 0, unknownCharts: 0, invalidEntries: 0 }, connection })),
  };
  const directory = await mkdtemp(join(tmpdir(), "machun-http-"));
  directories.push(directory);
  const dist = join(directory, "dist");
  await mkdir(dist);
  await writeFile(join(dist, "index.html"), "<html>local app</html>");
  await mkdir(join(dist, "assets"));
  await writeFile(join(dist, "assets", "mate-logo.webp"), "webp-test-asset");
  await mkdir(join(directory, ".machun.local"));
  await writeFile(join(directory, ".machun.local", "lxns.json"), "secret-vault");
  const database = openLocalDatabase(join(directory, ".machun.local"));
  databases.push(database);
  const catalog = loadLocalCatalog();
  const workspace = new WorkspaceRepository(database.db);
  const server = createAppServer({
    manager: async () => manager, workspace, catalog,
    distDirectory: dist, additionalOrigins: ["http://127.0.0.1:4399"], ...options,
  });
  servers.push(server);
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  const port = address.port;
  const send = (path: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}) => new Promise<{ status: number; text: string; headers: Record<string, unknown> }>((resolve, reject) => {
    const request = httpRequest({ hostname: "127.0.0.1", port, path, method: options.method ?? "GET", headers: options.headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode!, text: Buffer.concat(chunks).toString(), headers: response.headers }));
    });
    request.on("error", reject);
    request.end(options.body);
  });
  return { manager, send, port, catalog };
}

const writeHeaders = { "Content-Type": "application/json", "X-Machun-Request": "1" };

describe("local HTTP boundary", () => {
  it("loads and writes the local workspace without a session", async () => {
    const { send, catalog } = await setup();
    const first = await send("/api/workspace");
    expect(first.status).toBe(200);
    expect(first.headers["set-cookie"]).toBeUndefined();
    expect(JSON.parse(first.text)).toMatchObject({ revision: 0, state: { scores: {} } });
    const response = await send("/api/catalog");
    expect(JSON.parse(response.text).charts).toHaveLength(catalog.charts.length);

    const { id, difficulty } = catalog.charts[0];
    const key = `${id}:${difficulty}`;
    const stored = await send("/api/workspace/actions", {
      method: "POST", headers: writeHeaders, body: JSON.stringify({ type: "manual", key, score: "1005000" }),
    });
    expect(stored.status).toBe(200);
    const workspace = JSON.parse((await send("/api/workspace")).text);
    expect(workspace).toMatchObject({
      revision: 1, state: { scores: { [key]: { score: 1005000 } } },
    });
    for (const action of [{ type: "manual", key, score: "1006000" }, { type: "delete", key }]) {
      const rejected = await send("/api/workspace/actions", {
        method: "POST", headers: writeHeaders, body: JSON.stringify(action),
      });
      expect(rejected.status).toBe(400);
      expect(JSON.parse(rejected.text).code).toBe("INVALID_REQUEST");
    }
    expect(JSON.parse((await send("/api/workspace")).text)).toEqual(workspace);
    expect((await send("/api/auth/session")).status).toBe(404);
    expect((await send("/api/auth/login", { method: "POST", headers: writeHeaders, body: "{}" })).status).toBe(404);
  });

  it("limits API access to loopback hosts and preserves the dev proxy host", async () => {
    const { send, port } = await setup();
    for (const host of [`203.0.113.12:${port}`, `0.0.0.0:${port}`, "fake.localhost:4399"]) {
      expect((await send("/api/workspace", { headers: { Host: host, "X-Forwarded-Host": `127.0.0.1:${port}` } })).status).toBe(403);
    }
    expect((await send("/api/workspace", { headers: { Host: "127.0.0.1:4399" } })).status).toBe(200);
    expect((await send("/api/workspace", { headers: { "Sec-Fetch-Site": "cross-site" } })).status).toBe(403);
  });

  it("serves the app and safe status metadata", async () => {
    const { send } = await setup();
    expect(await send("/")).toMatchObject({ status: 200, text: "<html>local app</html>" });
    const status = await send("/api/sources");
    expect(status.status).toBe(200);
    expect(status.headers["cache-control"]).toBe("no-store");
    expect(status.headers["access-control-allow-origin"]).toBeUndefined();
    const logo = await send("/assets/mate-logo.webp");
    expect(logo).toMatchObject({ status: 200, text: "webp-test-asset" });
    expect(logo.headers["content-type"]).toBe("image/webp");
  });

  it("serves approved local covers and offers the original URL until downloaded", async () => {
    const directory = await mkdtemp(join(tmpdir(), "machun-http-covers-"));
    directories.push(directory);
    const coverUrl = "https://otoge-db.net/chunithm/jacket/jacket.jpg";
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]);
    const covers = new CoverCache(join(directory, "cover-cache"), [{ coverUrl }], async () => new Response(jpeg));
    const { send } = await setup({ covers });
    try {
      expect(await send("/api/covers/jacket.jpg")).toMatchObject({
        status: 302, headers: { location: coverUrl, "cache-control": "no-store" },
      });
      expect((await send("/api/covers/other.jpg")).status).toBe(404);
      expect((await send("/api/covers/download", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status).toBe(403);
      expect((await send("/api/covers/download", { method: "POST", headers: writeHeaders, body: '{"extra":true}' })).status).toBe(400);
      expect((await send("/api/covers/download", { method: "POST", headers: writeHeaders, body: "{}" })).status).toBe(202);
      await vi.waitFor(async () => {
        const status = await send("/api/covers/status");
        expect(JSON.parse(status.text)).toEqual({ state: "complete", total: 1, cached: 1, failed: 0 });
      });
      expect(await send("/api/covers/jacket.jpg")).toMatchObject({
        status: 200, text: Buffer.from(jpeg).toString(), headers: {
          "content-type": "image/jpeg", "content-length": String(jpeg.length), "x-content-type-options": "nosniff",
        },
      });
      expect(await send("/api/covers/jacket.jpg", { method: "HEAD" })).toMatchObject({ status: 200, text: "" });
    } finally {
      await covers.close();
    }
  });

  it("rejects forged hosts, cross-site origins and simple form requests", async () => {
    const { send, manager } = await setup();
    expect((await send("/api/sources", { headers: { Host: "attacker.example" } })).status).toBe(403);
    expect((await send("/api/sources", { headers: { Origin: "https://attacker.example" } })).status).toBe(403);
    expect((await send("/api/sources/lxns/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status).toBe(403);
    expect((await send("/api/sources/lxns/sync", { method: "POST", headers: { ...writeHeaders, "Content-Type": "text/plain" }, body: "{}" })).status).toBe(415);
    expect(manager.sync).not.toHaveBeenCalled();
  });

  it("accepts same-origin writes, rejects arbitrary sources and invalid methods", async () => {
    const { send, manager, port } = await setup();
    expect((await send("/api/sources/lxns/sync", { method: "POST", headers: { ...writeHeaders, Origin: `http://127.0.0.1:${port}` }, body: "{}" })).status).toBe(200);
    expect(manager.sync).toHaveBeenCalledWith();
    expect(JSON.parse((await send("/api/sources")).text).sources.map((source: SourceConnection) => source.source)).toEqual(["lxns"]);
    for (const source of ["unknown", "rin", "munet", "otogame"]) {
      expect((await send(`/api/sources/${source}/sync`, { method: "POST", headers: writeHeaders, body: "{}" })).status).toBe(404);
    }
    expect((await send("/api/sources/lxns/sync")).status).toBe(405);
  });

  it("rejects removed score override options before contacting a source", async () => {
    const { send, manager } = await setup();
    for (const input of [
      { mergeOptions: { overwriteMunet: true } },
      { mergeOptions: { overwriteMunet: false } },
      { mergeOptions: {} },
      { overwriteMunet: true },
      { full: true },
    ]) {
      const response = await send("/api/sources/lxns/sync", { method: "POST", headers: writeHeaders, body: JSON.stringify(input) });
      expect(response.status).toBe(400);
      expect(JSON.parse(response.text).code).toBe("INVALID_REQUEST");
    }
    expect(manager.sync).not.toHaveBeenCalled();
  });

  it("rejects malformed and oversized JSON before running source operations", async () => {
    const { send, manager } = await setup();
    for (const content of ["not-json", "[]"]) {
      expect((await send("/api/sources/lxns/bind", { method: "POST", headers: writeHeaders, body: content })).status).toBe(400);
    }
    expect((await send("/api/sources/lxns/bind", { method: "POST", headers: writeHeaders, body: JSON.stringify({ token: "x".repeat(17_000) }) })).status).toBe(413);
    expect(manager.bind).not.toHaveBeenCalled();
  });

  it("cannot serve the credential vault, dotfiles or encoded parent traversal", async () => {
    const { send } = await setup();
    for (const path of ["/.machun.local/lxns.json", "/..%2f.machun.local/lxns.json", "/%2e%2e/.machun.local/lxns.json", "/.env"]) {
      const response = await send(path);
      expect(response.status).toBe(404);
      expect(response.text).not.toContain("secret-vault");
    }
  });

  it("returns controlled source errors but strips unexpected exception messages", async () => {
    const { send, manager } = await setup();
    vi.mocked(manager.sync).mockRejectedValueOnce(new Error("Authorization: private-token"));
    const failure = await send("/api/sources/lxns/sync", { method: "POST", headers: writeHeaders, body: "{}" });
    expect(failure.status).toBe(500);
    expect(failure.text).not.toContain("private-token");
    vi.mocked(manager.sync).mockRejectedValueOnce(new SyncError("AUTH_REQUIRED", "请重新登录", 401));
    expect((await send("/api/sources/lxns/sync", { method: "POST", headers: writeHeaders, body: "{}" })).status).toBe(401);
  });
});
