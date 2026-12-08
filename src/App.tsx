import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CatalogChart } from "./types";
import { chartKey } from "./core/b30";
import { CATALOG_DATE, CATALOG_DISPLAY_NAME, CATALOG_VERSION, catalog, catalogByKey } from "./core/catalog";
import { createB30Export, createB30CandidatesExport, createAjB30Export, createB50Export, generateB30Png } from "./core/b30Export";
import { createDownloadResource, type DownloadResource } from "./core/fileDelivery";
import { ImageExportDialog } from "./components/ImageExportDialog";
import type { WorkspaceSnapshot } from "./accountTypes";
import { useWorkspace } from "./components/useWorkspace";
import { useCoverDownload } from "./components/useCoverDownload";
import { useSourceSync } from "./components/SourceSyncControls";
import { WorkspaceNavigation, workspacePanelId, type WorkspacePanel } from "./components/WorkspaceNavigation";
import { WorkspaceSettings } from "./components/WorkspaceSettings";
import { B30Section, type B30ImageMode } from "./components/B30Section";
import { RecordsSection } from "./components/RecordsSection";
import { ConstantTableSection } from "./components/ConstantTableSection";
import { TitleSection } from "./components/TitleSection";
import { SongDetailsDialog } from "./components/SongDetailsDialog";
import { getSongCharts } from "./core/songDetails";
import { CoverRevisionContext } from "./components/coverRevision";
import {
  SCORE_SOURCE_LABELS,
  type SourceImportReport,
} from "./core/sources";

type NoticeKind = "success" | "warning" | "error";

interface Notice {
  kind: NoticeKind;
  text: string;
}

function sourceReportText(report: SourceImportReport): string {
  const changed = report.importedScores + report.updatedScores;
  return `已写入 ${changed} 条（新增 ${report.importedScores}、更新 ${report.updatedScores}），跳过 ${report.skippedScores + report.unknownCharts + report.invalidEntries} 条`;
}

interface AppProps {
  initial: WorkspaceSnapshot;
  initialNotice?: string;
}

function App({ initial, initialNotice }: AppProps) {
  const workspace = useWorkspace(initial);
  const localState = workspace.snapshot.state;
  const [activePanel, setActivePanel] = useState<WorkspacePanel>("b30");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(initialNotice ? { kind: "warning", text: initialNotice } : null);
  const covers = useCoverDownload(setNotice);
  const [selectedSong, setSelectedSong] = useState<CatalogChart | null>(null);
  const selectedAliases = useMemo(() => selectedSong ? [...new Set([
    ...catalog.filter(chart => chart.id === selectedSong.id).flatMap(chart => chart.nickname),
    ...(localState.nicknameOverrides[selectedSong.id] ?? []),
  ].map(alias => alias.trim()).filter(Boolean))] : [], [selectedSong, localState.nicknameOverrides]);
  const [scoreEntry, setScoreEntry] = useState<{ chart: CatalogChart; score: string } | null>(null);
  const [scoreEntryError, setScoreEntryError] = useState<string | null>(null);
  const scoreEntryDialogRef = useRef<HTMLDialogElement>(null);
  const [exportingImage, setExportingImage] = useState(false);
  const [imageExport, setImageExport] = useState<{ file: DownloadResource; label: string; missingCovers: number } | null>(null);
  const imageExportRef = useRef<DownloadResource | null>(null);
  const imageGeneration = useRef({ version: 0, running: false });
  const sourceSync = useSourceSync((result) => {
    if (!result.workspace) throw new Error("同步未返回已保存的工作区，请更新本地服务后重试。");
    workspace.apply(result.workspace);
    setNotice({ kind: result.report.invalidEntries + result.report.unknownCharts > 0 ? "warning" : "success",
      text: `${SCORE_SOURCE_LABELS[result.source]}同步完成：${sourceReportText(result.report)}` });
  });

  const imageExportDisabled = exportingImage || sourceSync.loading;

  useEffect(() => {
    if (scoreEntry && !scoreEntryDialogRef.current?.open) scoreEntryDialogRef.current?.showModal();
    if (!scoreEntry) scoreEntryDialogRef.current?.close();
  }, [scoreEntry]);

  useEffect(() => () => {
    imageGeneration.current.version++;
    imageGeneration.current.running = false;
    imageExportRef.current?.dispose();
    imageExportRef.current = null;
  }, []);

  const closeImageExport = () => {
    imageExportRef.current?.dispose();
    imageExportRef.current = null;
    setImageExport(null);
  };

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 4_000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  const records = useMemo(
    () => Object.values(localState.scores)
      .filter((record) => catalogByKey.has(chartKey(record))),
    [localState.scores],
  );
  const b30 = useMemo(() => createB30Export(records, catalogByKey, CATALOG_VERSION), [records]);
  const exportB30Image = async (mode: B30ImageMode) => {
    if (imageGeneration.current.running) return;
    imageGeneration.current.running = true;
    const version = ++imageGeneration.current.version;
    setExportingImage(true);
    const imageLabel = mode === "b50" ? "B50" : mode === "aj" ? "AJ B30" : mode === "candidates" ? "B30 + 候选20" : "B30";
    setNotice({ kind: "success", text: `正在加载曲绘并生成 ${imageLabel} 图片` });
    try {
      const data = mode === "b50"
        ? createB50Export(records, catalogByKey, CATALOG_VERSION)
        : mode === "aj"
          ? createAjB30Export(records, catalogByKey, CATALOG_VERSION)
          : mode === "candidates"
            ? createB30CandidatesExport(records, catalogByKey, CATALOG_VERSION)
            : { ...b30, exportedAt: new Date().toISOString() };
      if (mode === "aj" && data.summary.filled === 0) {
        setNotice({ kind: "warning", text: "暂无定数 13.0+ 的 AJ 或 AJC 成绩。" });
        return;
      }
      const result = await generateB30Png(data, { nickname: sourceSync.connection.identity?.label });
      if (version !== imageGeneration.current.version) return;
      const file = createDownloadResource(result.blob, result.filename);
      imageExportRef.current?.dispose();
      imageExportRef.current = file;
      setImageExport({ file, label: imageLabel, missingCovers: result.missingCovers });
      setNotice({
        kind: result.missingCovers > 0 ? "warning" : "success",
        text: result.missingCovers > 0
          ? `${imageLabel} 图片已生成，${result.missingCovers} 张曲绘使用占位图`
          : `${imageLabel} 图片已生成，可在预览中保存`,
      });
    } catch (error) {
      if (version !== imageGeneration.current.version) return;
      setNotice({
        kind: "error",
        text: error instanceof Error ? error.message : `${imageLabel} 图片导出失败`,
      });
    } finally {
      if (version === imageGeneration.current.version) {
        imageGeneration.current.running = false;
        setExportingImage(false);
      }
    }
  };

  const handleSourceImport = async (file: File) => {
    if (file.size > 10 * 1024 * 1024) {
      setNotice({ kind: "error", text: "导入文件不能超过 10 MB" });
      return;
    }
    try {
      const raw = await file.text();
      const result = await workspace.action({ type: "import", source: "lxns", raw, filename: file.name });
      setNotice({ kind: result.report && result.report.invalidEntries + result.report.unknownCharts > 0 ? "warning" : "success",
        text: result.report ? `${SCORE_SOURCE_LABELS.lxns}导入完成：${sourceReportText(result.report)}` : result.notice ?? "导入完成" });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "来源数据导入失败" });
    }
  };

  const selectPanel = (panel: WorkspacePanel) => {
    if (panel === activePanel) return;
    setActivePanel(panel);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  return (<CoverRevisionContext.Provider value={covers.revision}>
    <div className="app-shell">
      <div className={activePanel === "b30" ? "workspace-b30-view" : undefined}>
        <header className="site-header">
          <div className="brand-block">
            <h1>MACHUN<span>1</span></h1>
            <div className="catalog-stamp" aria-label="曲库版本">
              <span>{CATALOG_DISPLAY_NAME}</span>
              <time dateTime={CATALOG_DATE}>{CATALOG_DATE.replaceAll("-", ".")}</time>
              <span className="catalog-count">{catalog.length.toLocaleString("zh-CN")} 张</span>
            </div>
          </div>
          <div className="site-header-tools">
            <WorkspaceNavigation activePanel={activePanel} onSelect={selectPanel} />
            <div className="site-header-settings">
              <WorkspaceSettings covers={covers} sourceSync={sourceSync} onOpenChange={setSettingsOpen}
                onImportSource={file => { void handleSourceImport(file); }}
                feedback={settingsOpen && notice && <p className={`settings-feedback ${notice.kind}`} role="status">{notice.text}</p>} />
            </div>
          </div>
        </header>

        {workspace.error && (
          <div className="status-banner error" role="alert">
            <div>
              <strong>数据库请求失败</strong>
              <span>{workspace.error} 当前页面数据保留。</span>
            </div>
            <button type="button" onClick={() => { void workspace.reload(); }}>重新读取</button>
          </div>
        )}

        {!settingsOpen && notice && <div className={`toast ${notice.kind}`} role="status">{notice.text}</div>}

        <main className="workspace-main">
          <B30Section id={workspacePanelId("b30")} active={activePanel === "b30"} data={b30}
            exporting={exportingImage} exportDisabled={imageExportDisabled}
            onExport={mode => { void exportB30Image(mode); }}
            onOpenSong={slot => { setSelectedSong(catalogByKey.get(chartKey(slot)) ?? null); }} />

          <div id={workspacePanelId("records")} hidden={activePanel !== "records"}>
            <RecordsSection
              scores={localState.scores}
              nicknameOverrides={localState.nicknameOverrides}
              disabled={workspace.busy}
              onEnterScore={(chart) => {
                setScoreEntryError(null);
                setScoreEntry({ chart, score: "" });
              }}
              onOpenSong={setSelectedSong}
            />
          </div>
          <div id={workspacePanelId("constants")} hidden={activePanel !== "constants"}>
            <ConstantTableSection scores={localState.scores} onOpenSong={setSelectedSong} active={activePanel === "constants"} />
          </div>
          <div id={workspacePanelId("titles")} hidden={activePanel !== "titles"}>
            <TitleSection scores={localState.scores} onOpenSong={setSelectedSong} />
          </div>
        </main>
      </div>

      <footer>
        <span>UNOFFICIAL FAN TOOL</span>
        <p>曲库、定数和曲绘来自落雪公开数据。</p>
      </footer>

      {selectedSong && <SongDetailsDialog
        chart={selectedSong}
        charts={getSongCharts(selectedSong.id)}
        scores={localState.scores}
        aliases={selectedAliases}
        personalAliases={localState.nicknameOverrides[selectedSong.id] ?? []}
        onSaveAliases={async (aliases) => { await workspace.action({ type: "aliases", id: selectedSong.id, aliases }); }}
        onClose={() => setSelectedSong(null)}
      />}

      {activePanel === "b30" && imageExport && <ImageExportDialog
        file={imageExport.file}
        label={imageExport.label}
        missingCovers={imageExport.missingCovers}
        onClose={closeImageExport}
      />}

      <dialog ref={scoreEntryDialogRef} className="modal score-entry-dialog" aria-labelledby="score-entry-title" onCancel={() => setScoreEntry(null)}>
        {scoreEntry && <form onSubmit={async (event) => {
          event.preventDefault();
          if (workspace.busy) return;
          try {
            const result = await workspace.action({ type: "manual", key: chartKey(scoreEntry.chart), score: scoreEntry.score });
            setScoreEntry(null);
            setNotice({ kind: "success", text: result.notice ?? "分数已录入，来源标记为神秘游客" });
          } catch (error) {
            setScoreEntryError(error instanceof Error ? error.message : "录入失败");
          }
        }}>
          <h2 id="score-entry-title">录入分数</h2>
          <p>{scoreEntry.chart.title} · {scoreEntry.chart.difficulty}</p>
          <label className="field-group">
            <span>分数</span>
            <input autoFocus inputMode="numeric" value={scoreEntry.score}
              aria-invalid={Boolean(scoreEntryError)} aria-describedby={scoreEntryError ? "score-entry-error" : undefined}
              onChange={(event) => { setScoreEntry({ ...scoreEntry, score: event.target.value }); setScoreEntryError(null); }} />
          </label>
          {scoreEntryError && <p id="score-entry-error" role="alert">{scoreEntryError}</p>}
          <div className="modal-actions">
            <button type="button" onClick={() => setScoreEntry(null)}>取消</button>
            <button type="submit" className="confirm" disabled={workspace.busy}>保存分数</button>
          </div>
        </form>}
      </dialog>

    </div></CoverRevisionContext.Provider>
  );
}

export default App;
