import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CoverCache } from "./coverCache";

const directories: string[] = [];
const caches: CoverCache[] = [];
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]);
const url = (filename: string) => `https://otoge-db.net/chunithm/jacket/${filename}`;

afterEach(async () => {
  await Promise.all(caches.splice(0).map(cache => cache.close()));
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

async function setup() {
  const directory = await mkdtemp(join(tmpdir(), "machun-covers-"));
  directories.push(directory);
  return join(directory, "cover-cache");
}

describe("cover cache", () => {
  it("deduplicates approved covers, downloads missing files and retries only missing covers", async () => {
    const directory = await setup();
    const charts = [
      { coverUrl: url("cached.jpg") }, { coverUrl: url("cached.jpg") },
      { coverUrl: url("download.jpg") }, { coverUrl: url("retry.jpg") },
      { coverUrl: "https://example.test/ignored.jpg" },
    ];
    await mkdir(directory);
    await writeFile(join(directory, "cached.jpg"), jpeg);
    let retryAvailable = false;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const fetcher = vi.fn<typeof fetch>(async request => {
      await gate;
      if (!retryAvailable && request === url("retry.jpg")) return new Response("<html>temporary failure</html>");
      return new Response(jpeg);
    });
    const cache = new CoverCache(directory, charts, fetcher);
    caches.push(cache);
    expect(await cache.status()).toEqual({ state: "idle", total: 3, cached: 1, failed: 0 });
    expect(await cache.lookup("cached.jpg")).toEqual({ url: url("cached.jpg"), data: Buffer.from(jpeg) });
    expect(await cache.lookup("download.jpg")).toEqual({ url: url("download.jpg"), data: null });
    expect(await cache.lookup("ignored.jpg")).toBeUndefined();
    expect(await cache.start()).toMatchObject({ state: "downloading", cached: 1 });
    expect(await cache.start()).toMatchObject({ state: "downloading", cached: 1 });
    release();
    await vi.waitFor(async () => expect(await cache.status()).toEqual({ state: "complete", total: 3, cached: 2, failed: 1 }));
    expect(fetcher.mock.calls.map(([request]) => request).sort()).toEqual([url("download.jpg"), url("retry.jpg")]);
    expect(await readFile(join(directory, "download.jpg"))).toEqual(Buffer.from(jpeg));
    expect((await readdir(directory)).sort()).toEqual(["cached.jpg", "download.jpg"]);

    retryAvailable = true;
    await cache.start();
    await vi.waitFor(async () => expect(await cache.status()).toEqual({ state: "complete", total: 3, cached: 3, failed: 0 }));
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls.at(-1)?.[0]).toBe(url("retry.jpg"));
    const restarted = new CoverCache(directory, charts, fetcher);
    caches.push(restarted);
    expect(await restarted.status()).toEqual({ state: "idle", total: 3, cached: 3, failed: 0 });
  });

  it("falls back from invalid files and leaves oversized downloads outside the cache", async () => {
    const directory = await setup();
    await mkdir(directory);
    await writeFile(join(directory, "bad.jpg"), "not a JPEG");
    const fetcher = vi.fn<typeof fetch>(async () => new Response(jpeg, { headers: { "Content-Length": "6000000" } }));
    const cache = new CoverCache(directory, [{ coverUrl: url("bad.jpg") }], fetcher);
    caches.push(cache);
    expect(await cache.lookup("bad.jpg")).toEqual({ url: url("bad.jpg"), data: null });
    await cache.start();
    await vi.waitFor(async () => expect(await cache.status()).toEqual({ state: "complete", total: 1, cached: 0, failed: 1 }));
    expect(await cache.lookup("bad.jpg")).toEqual({ url: url("bad.jpg"), data: null });
    expect(fetcher.mock.calls[0][1]).toMatchObject({ redirect: "error" });
    expect(await readdir(directory)).toEqual(["bad.jpg"]);
  });

  it("caches LXNS PNGs and rejects a JPEG served under a PNG path", async () => {
    const directory = await setup();
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XzesAAAAASUVORK5CYII=", "base64");
    const coverUrl = "https://assets2.lxns.net/chunithm/jacket/3.png";
    const wrongFormatUrl = "https://assets2.lxns.net/chunithm/jacket/4.png";
    const fetcher = vi.fn<typeof fetch>(async request => new Response(request === coverUrl ? Uint8Array.from(png) : jpeg));
    const cache = new CoverCache(directory, [{ coverUrl }, { coverUrl: wrongFormatUrl }], fetcher);
    caches.push(cache);

    await cache.start();
    await vi.waitFor(async () => expect(await cache.status()).toEqual({ state: "complete", total: 2, cached: 1, failed: 1 }));
    expect(await cache.lookup("3.png")).toEqual({ url: coverUrl, data: png });
    expect(await cache.lookup("4.png")).toEqual({ url: wrongFormatUrl, data: null });
  });

  it("falls back to the original cover when the cache directory is a symlink", async () => {
    const directory = await setup();
    const redirectedDirectory = await setup();
    await mkdir(redirectedDirectory);
    await writeFile(join(redirectedDirectory, "cover.jpg"), jpeg);
    await symlink(redirectedDirectory, directory, "dir");
    const fetcher = vi.fn<typeof fetch>();
    const cache = new CoverCache(directory, [{ coverUrl: url("cover.jpg") }], fetcher);
    caches.push(cache);
    expect(await cache.status()).toEqual({ state: "idle", total: 1, cached: 0, failed: 0 });
    expect(await cache.lookup("cover.jpg")).toEqual({ url: url("cover.jpg"), data: null });
    await cache.start();
    await vi.waitFor(async () => expect(await cache.status()).toEqual({ state: "complete", total: 1, cached: 0, failed: 1 }));
    expect(fetcher).not.toHaveBeenCalled();
    expect(await readdir(redirectedDirectory)).toEqual(["cover.jpg"]);
  });
});
