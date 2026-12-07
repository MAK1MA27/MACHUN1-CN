import { useRef, type ReactNode } from "react";
import { SCORE_SOURCE_LABELS } from "../core/sources";
import { SourceSyncControls, type useSourceSync } from "./SourceSyncControls";
import type { useCoverDownload } from "./useCoverDownload";
import "./WorkspaceSettings.css";

const LXNS_API_DOCS = "https://maimai.lxns.net/docs/api/chunithm";

interface WorkspaceSettingsProps {
  covers: Pick<ReturnType<typeof useCoverDownload>, "label" | "disabled" | "start">;
  sourceSync: ReturnType<typeof useSourceSync>;
  onImportSource: (file: File) => void;
  onOpenChange: (open: boolean) => void;
  feedback?: ReactNode;
}

export function WorkspaceSettings({ covers, sourceSync, onImportSource, onOpenChange, feedback }: WorkspaceSettingsProps) {
  const settings = useRef<HTMLDialogElement>(null);
  const help = useRef<HTMLDialogElement>(null);
  const sourceFile = useRef<HTMLInputElement>(null);

  return <>
    <button type="button" className="workspace-settings-trigger" aria-haspopup="dialog" aria-controls="workspace-settings"
      onClick={() => {
        settings.current?.showModal();
        onOpenChange(true);
      }}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 6h5m4 0h7M4 12h9m4 0h3M4 18h3m4 0h9" />
        <circle cx="11" cy="6" r="2" /><circle cx="15" cy="12" r="2" /><circle cx="9" cy="18" r="2" />
      </svg>
      设置
    </button>
    <dialog ref={settings} className="workspace-settings-dialog" id="workspace-settings" aria-labelledby="workspace-settings-title"
      onClose={() => onOpenChange(false)} onClick={event => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}>
      <header className="workspace-settings-heading">
        <h2 id="workspace-settings-title">设置</h2>
        <button type="button" className="workspace-settings-close" aria-label="关闭设置" onClick={() => settings.current?.close()}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
      </header>
      <div className="workspace-settings-content">
        <section className="account-data-toolbar" aria-labelledby="account-data-title">
          <h3 id="account-data-title">本地数据</h3>
          <button type="button" disabled={covers.disabled} onClick={() => { void covers.start(); }}>{covers.label}</button>
        </section>
        <section className="workspace-source-settings" aria-labelledby="workspace-sources-title">
          <h3 id="workspace-sources-title">成绩来源</h3>
          {sourceSync.serviceError && <div className="source-service-error" role="alert">
            <p>{sourceSync.serviceError}</p>
            <button type="button" onClick={() => { void sourceSync.refresh(); }}>重新连接</button>
          </div>}
          <article className="source-card lxns">
            <div className="source-card-heading">
              <h3>国服 · 落雪</h3>
              <div className="source-card-tools">
                <span className="score-source lxns">{SCORE_SOURCE_LABELS.lxns}</span>
                <button type="button" className="source-help-button" aria-haspopup="dialog" aria-controls="source-help"
                  aria-label="查看国服落雪同步帮助" onClick={() => help.current?.showModal()}>?</button>
              </div>
            </div>
            <SourceSyncControls controller={sourceSync} />
            <div className="source-actions split">
              <button type="button" className="source-import-button" onClick={() => sourceFile.current?.click()}>选择落雪 CSV / JSON</button>
              <a href={LXNS_API_DOCS} target="_blank" rel="noreferrer">API 文档</a>
            </div>
          </article>
          <input ref={sourceFile} type="file" accept="application/json,text/csv,.json,.csv" hidden
            onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) onImportSource(file);
            }} />
        </section>
      </div>
      {feedback}
    </dialog>
    <dialog ref={help} className="modal source-help-modal" id="source-help" aria-labelledby="source-help-title"
      onClick={event => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}>
      <div className="source-help-heading">
        <h2 id="source-help-title">国服 · 落雪同步方法</h2>
        <button type="button" aria-label="关闭帮助" onClick={() => help.current?.close()}>关闭</button>
      </div>
      <ol className="source-help-steps">
        <li>在落雪账号详情中生成个人 API 密钥。</li>
        <li>在设置的「成绩来源」中粘贴 Token，点击「保存 Token」。</li>
        <li>绑定成功后点击「同步成绩」，同步会合并更高分和达成标记。</li>
        <li>也可以在落雪「中二节奏 → 成绩管理 → 备份成绩」导出成绩，再通过「选择落雪 CSV / JSON」导入。</li>
      </ol>
      <dl className="source-help-details">
        <div>
          <dt>支持格式</dt>
          <dd>支持 chunithm-scores.csv 的 id、level_index、score、upload_time 列，以及落雪标准 success/code/data JSON。</dd>
        </div>
        <div className="caution">
          <dt>安全提示</dt>
          <dd>Token 由本机保存。解绑可清除已保存的 Token。</dd>
        </div>
      </dl>
      <div className="source-help-actions">
        <a href={`${LXNS_API_DOCS}#个人-api`} target="_blank" rel="noreferrer">查看个人 API 文档</a>
      </div>
    </dialog>
  </>;
}
