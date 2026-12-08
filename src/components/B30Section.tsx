import { useContext, useEffect, useRef, useState } from "react";
import type { B30ExportSlot, B30ExportV3 } from "../core/b30Export";
import { coverImageUrl } from "../core/coverUrls";
import { formatScore, scoreGrade } from "../core/rating";
import { COMBO_LABELS } from "../core/scoreAchievements";
import { CoverRevisionContext } from "./coverRevision";
import "./B30Section.css";

export type B30ImageMode = "b30" | "candidates" | "aj" | "b50";

const EXPORT_ACTIONS = [
  { mode: "b30", label: "导出 B30 图片" },
  { mode: "candidates", label: "导出 B30 + 候选20 图片" },
  { mode: "aj", label: "导出 AJ B30 图片", title: "统计定数 13.0+ 的 AJ / AJC 谱面，按单曲 Rating 取前 30" },
  { mode: "b50", label: "导出 B50 图片", title: "国服当前版本曲目取 NEW 20，旧版本曲目取 OLD 30，平均 Rating 固定除以 50" },
] as const;

interface B30SectionProps {
  id: string;
  active: boolean;
  data: Pick<B30ExportV3, "b30" | "summary">;
  exporting: boolean;
  exportDisabled: boolean;
  onExport: (mode: B30ImageMode) => void;
  onOpenSong: (slot: B30ExportSlot) => void;
}

export function B30Section({ id, active, data, exporting, exportDisabled, onExport, onOpenSong }: B30SectionProps) {
  const coverRevision = useContext(CoverRevisionContext);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportControl = useRef<HTMLDivElement>(null);
  const exportToggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!exportMenuOpen) return;
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !exportControl.current?.contains(event.target)) setExportMenuOpen(false);
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [exportMenuOpen]);

  function closeExportMenu() {
    setExportMenuOpen(false);
    if (exportMenuOpen) exportToggle.current?.focus({ preventScroll: true });
  }

  return <section id={id} className="b30-section" aria-labelledby="b30-title" hidden={!active}>
    <div className="b30-toolbar">
      <div className="b30-heading">
        <h2 id="b30-title">BEST 30</h2>
        <div className="b30-rating"><span>Rating</span><strong>{data.summary.average.toFixed(4)}</strong></div>
      </div>
      <div ref={exportControl} className="b30-export-control" data-expanded={exportMenuOpen}
        onBlur={event => {
          if (exportMenuOpen && event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) {
            setExportMenuOpen(false);
          }
        }}
        onKeyDown={event => {
          if (event.key !== "Escape" || !exportMenuOpen) return;
          event.preventDefault();
          event.stopPropagation();
          closeExportMenu();
        }}>
        <button ref={exportToggle} type="button" className="b30-export-toggle" aria-expanded={exportMenuOpen}
          aria-controls="b30-export-actions" onClick={() => setExportMenuOpen(open => !open)}>
          {exporting ? "正在生成图片" : "导出图片"}
        </button>
        <div id="b30-export-actions" className="b30-export-actions">
          {EXPORT_ACTIONS.map(action => <button key={action.mode} type="button"
            className={action.mode === "b30" ? "primary" : undefined} title={"title" in action ? action.title : undefined}
            disabled={exportDisabled} onClick={() => { closeExportMenu(); onExport(action.mode); }}>
            {action.mode === "b30" && exporting ? "正在生成图片" : action.label}
          </button>)}
        </div>
      </div>
    </div>
    <ol className="b30-preview" role="list" aria-label="B30 分表预览">
      {data.b30.map((slot, index) => {
        const rank = index + 1;
        const rankLabel = `#${String(rank).padStart(2, "0")}`;
        if (!slot) return <li key={rank} className="b30-preview-slot" data-rank={rank} aria-label={`第 ${rank} 位，空位`}>
          <div className="b30-preview-empty" aria-hidden="true">
            <span className="b30-preview-rank">{rankLabel}</span><span className="b30-preview-placeholder">—</span>
          </div>
        </li>;

        const chartLabel = `${slot.difficulty} ${slot.constant.toFixed(1)}`;
        const score = formatScore(slot.score);
        const rating = slot.rating.toFixed(4);
        const grade = scoreGrade(slot.score);
        const achievement = slot.combo ? `${grade} · ${COMBO_LABELS[slot.combo]}` : grade;
        const jacket = coverImageUrl(slot.coverUrl, coverRevision);
        return <li key={rank} className="b30-preview-slot" data-rank={rank} data-difficulty={slot.difficulty}>
          <button type="button" className="b30-preview-card" aria-haspopup="dialog"
            aria-label={`第 ${rank} 位，${slot.title}，${chartLabel}，分数 ${score}，Rating ${rating}，${achievement}`}
            title={`${slot.title} · ${chartLabel} · ${score} · Rating ${rating}`} onClick={() => onOpenSong(slot)}>
            <span className="b30-preview-rank" aria-hidden="true">{rankLabel}</span>
            <span className="b30-preview-cover cover-image" aria-hidden="true">
              {jacket && <img key={jacket} src={jacket} alt="" loading="lazy" decoding="async" crossOrigin="anonymous"
                onError={event => { event.currentTarget.style.opacity = "0"; }} />}
            </span>
            <span className="b30-preview-info">
              <span className="b30-preview-title">{slot.title}</span>
              <span className="b30-preview-meta">
                <span className="b30-preview-difficulty">{slot.difficulty}<span className="b30-preview-constant"> {slot.constant.toFixed(1)}</span></span>
                <span className="b30-preview-achievement">{achievement}</span>
              </span>
              <span className="b30-preview-metrics">
                <strong className="b30-preview-score">{score}</strong>
                <span className="b30-preview-rating">{rating}</span>
              </span>
            </span>
          </button>
        </li>;
      })}
    </ol>
  </section>;
}
