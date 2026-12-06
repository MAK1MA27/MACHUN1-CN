import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CoverDownloadStatus } from "../src/coverTypes";
import { catalogCoverFilename } from "../src/core/coverUrls";
import type { CatalogChart } from "../src/types";
import { SyncError } from "./provider";

const MAX_COVER_BYTES = 5 * 1024 * 1024;
const DOWNLOAD_WORKERS = 4;
const DOWNLOAD_TIMEOUT_MS = 15_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_END = Buffer.from('0000000049454e44ae426082', 'hex');

function isCover(bytes: Buffer, filename: string): boolean {
  if (bytes.length > MAX_COVER_BYTES) return false;
  if (filename.endsWith('.png')) {
    return bytes.length >= 57 && bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
      && bytes.subarray(-PNG_END.length).equals(PNG_END);
  }
  return bytes.length >= 5 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
}

async function downloadCover(fetcher: typeof fetch, url: string, filename: string, signal: AbortSignal): Promise<Buffer> {
  const response = await fetcher(url, {
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]),
  });
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > MAX_COVER_BYTES) {
    await response.body?.cancel();
    throw new Error("Invalid cover response");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_COVER_BYTES) throw new Error("Cover exceeds the download limit");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const data = Buffer.concat(chunks, size);
  if (!isCover(data, filename)) throw new Error("Invalid cover image");
  return data;
}

export class CoverCache {
  private readonly urls = new Map<string, string>();
  private readonly cached = new Set<string>();
  private readonly failures = new Set<string>();
  private state: CoverDownloadStatus["state"] = "idle";
  private initialScan?: Promise<void>;
  private job?: Promise<void>;
  private readonly shutdown = new AbortController();

  constructor(private readonly directory: string, charts: readonly Pick<CatalogChart, "coverUrl">[], private readonly fetcher = fetch) {
    for (const { coverUrl } of charts) {
      const filename = catalogCoverFilename(coverUrl);
      if (filename) this.urls.set(filename, coverUrl);
    }
  }

  private async scan(): Promise<void> {
    const directory = await lstat(this.directory).catch(() => undefined);
    if (!directory?.isDirectory()) return;
    const files = await readdir(this.directory, { withFileTypes: true }).catch(() => []);
    for (const file of files) {
      if (file.isFile() && this.urls.has(file.name)) this.cached.add(file.name);
    }
  }

  private snapshot(): CoverDownloadStatus {
    return { state: this.state, total: this.urls.size, cached: this.cached.size, failed: this.failures.size };
  }

  async status(): Promise<CoverDownloadStatus> {
    await (this.initialScan ??= this.scan());
    return this.snapshot();
  }

  async start(): Promise<CoverDownloadStatus> {
    await (this.initialScan ??= this.scan());
    if (this.shutdown.signal.aborted) throw new SyncError("SHUTTING_DOWN", "服务正在关闭。", 503);
    if (this.job) return this.snapshot();
    this.state = "downloading";
    this.failures.clear();
    this.job = this.downloadAll(this.shutdown.signal).catch(() => {
      for (const filename of this.urls.keys()) {
        if (!this.cached.has(filename)) this.failures.add(filename);
      }
    }).finally(() => {
      this.state = "complete";
      this.job = undefined;
    });
    return this.snapshot();
  }

  async close(): Promise<void> {
    this.shutdown.abort();
    await this.job;
  }

  async lookup(filename: string): Promise<{ url: string; data: Buffer | null } | undefined> {
    const url = this.urls.get(filename);
    if (!url) return;
    await (this.initialScan ??= this.scan());
    const directory = await lstat(this.directory).catch(() => undefined);
    if (!directory?.isDirectory()) {
      this.cached.delete(filename);
      return { url, data: null };
    }
    return { url, data: await this.read(filename) };
  }

  private async read(filename: string): Promise<Buffer | null> {
    const wasCached = this.cached.has(filename);
    try {
      const file = await open(join(this.directory, filename), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const info = await file.stat();
        if (info.isFile() && info.size <= MAX_COVER_BYTES) {
          const data = await file.readFile();
          if (isCover(data, filename)) {
            this.cached.add(filename);
            this.failures.delete(filename);
            return data;
          }
        }
      } finally {
        await file.close();
      }
    } catch { /* An unreadable cover can be served from its original URL. */ }
    if (wasCached) this.cached.delete(filename);
    return null;
  }

  private async downloadAll(signal: AbortSignal): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    if (!(await lstat(this.directory)).isDirectory()) throw new Error("Cover cache must be a directory");
    const queue = this.urls.entries();
    const worker = async () => {
      for (const [filename, url] of queue) {
        if (signal.aborted) return;
        try {
          if (await this.read(filename)) continue;
          const data = await downloadCover(this.fetcher, url, filename, signal);
          signal.throwIfAborted();
          const temporary = join(this.directory, `.${filename}.${randomUUID()}.tmp`);
          try {
            await writeFile(temporary, data, { flag: "wx", mode: 0o600 });
            await rename(temporary, join(this.directory, filename));
          } finally {
            await rm(temporary, { force: true });
          }
          this.cached.add(filename);
        } catch {
          if (!signal.aborted && !this.cached.has(filename)) this.failures.add(filename);
        }
      }
    };
    await Promise.all(Array.from({ length: DOWNLOAD_WORKERS }, worker));
  }
}
