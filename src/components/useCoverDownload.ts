import { useCallback, useEffect, useRef, useState } from 'react';
import type { CoverDownloadStatus } from '../coverTypes';
import { workspaceClient } from '../core/workspaceClient';

const POLL_INTERVAL = 1000;

export function useCoverDownload(notify: (notice: { kind: 'success' | 'warning' | 'error'; text: string }) => void) {
  const [status, setStatus] = useState<CoverDownloadStatus>();
  const [starting, setStarting] = useState(false);
  const [revision, setRevision] = useState(0);
  const initialRead = useRef<AbortController | null>(null);
  const startRequest = useRef<AbortController | null>(null);
  const cachedBeforeDownload = useRef(0);
  const downloading = status?.state === 'downloading';

  const update = useCallback((next: CoverDownloadStatus) => {
    setStatus(next);
    if (next.state !== 'complete') return;
    if (next.cached > cachedBeforeDownload.current) setRevision(current => current + 1);
    const progress = `${next.cached}/${next.total}`;
    notify(next.failed
      ? { kind: 'warning', text: `已保存 ${progress} 张封面，${next.failed} 张下载失败，可重试。` }
      : { kind: 'success', text: `封面下载完成，已保存 ${progress} 张。` });
  }, [notify]);

  useEffect(() => {
    const controller = new AbortController();
    initialRead.current = controller;
    void workspaceClient.coverStatus(controller.signal).then(next => {
      if (controller.signal.aborted) return;
      cachedBeforeDownload.current = next.cached;
      setStatus(next);
    }).catch(() => { /* The button remains available to retry the request. */ });
    return () => {
      controller.abort();
      startRequest.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!downloading) return;
    const controller = new AbortController();
    let timer: number;
    let reportedPollError = false;

    async function poll() {
      try {
        const next = await workspaceClient.coverStatus(controller.signal);
        if (controller.signal.aborted) return;
        reportedPollError = false;
        update(next);
        if (next.state !== 'downloading') return;
      } catch {
        if (controller.signal.aborted) return;
        if (!reportedPollError) notify({ kind: 'warning', text: '暂时无法读取封面下载进度，正在重试。' });
        reportedPollError = true;
      }
      timer = window.setTimeout(poll, POLL_INTERVAL);
    }

    timer = window.setTimeout(poll, POLL_INTERVAL);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [downloading, notify, update]);

  async function start() {
    if (startRequest.current || downloading) return;
    initialRead.current?.abort();
    const controller = new AbortController();
    startRequest.current = controller;
    cachedBeforeDownload.current = status?.cached ?? 0;
    setStarting(true);
    try {
      const next = await workspaceClient.downloadCovers(controller.signal);
      if (!controller.signal.aborted) update(next);
    }
    catch (error) {
      if (!controller.signal.aborted) notify({ kind: 'error', text: error instanceof Error ? error.message : '封面下载启动失败。' });
    } finally {
      startRequest.current = null;
      if (!controller.signal.aborted) setStarting(false);
    }
  }

  const label = starting ? '正在开始下载'
    : downloading ? `下载中 ${status.cached}/${status.total}`
    : status?.failed ? '继续下载封面' : '下载封面';
  return { label, disabled: starting || downloading, revision, start };
}
