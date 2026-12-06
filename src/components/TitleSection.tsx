import { useContext, useMemo, useState, type CSSProperties } from "react";
import { chartKey } from "../core/b30";
import { CATALOG_GAME_VERSION, catalog } from "../core/catalog";
import { CONSTANT_TABLE_DIFFICULTY_COLORS } from "../core/constantTable";
import { coverImageUrl } from "../core/coverUrls";
import { getRecordsFilterOptions } from "../core/recordsView";
import { getOfficialTitlePreview } from "../core/titlePreviews";
import {
  buildTitleProgress, groupTitleChartsByConstant, TITLE_DIFFICULTIES, TITLE_PLATES, TITLE_REQUIREMENTS,
  type TitleDifficulty, type TitlePlate,
} from "../core/titleProgress";
import type { CatalogChart, SingleRating } from "../types";
import { CollapsibleSection } from "./CollapsibleSection";
import { CoverRevisionContext } from "./coverRevision";
import "./ConstantTableSection.css";
import "./TitleSection.css";

const difficultyLabels: Record<TitleDifficulty, string> = { MAS: "紫谱", EXP: "红谱", ADV: "黄谱", BAS: "绿谱" };

export function TitleSection({ scores, onOpenSong }: {
  scores: Record<string, SingleRating>;
  onOpenSong: (chart: CatalogChart) => void;
}) {
  const coverRevision = useContext(CoverRevisionContext);
  const versions = useMemo(() => getRecordsFilterOptions(catalog.filter(chart => chart.difficulty !== "ULT")).versions, [catalog]);
  const [selectedVersion, setSelectedVersion] = useState(CATALOG_GAME_VERSION);
  const [difficulty, setDifficulty] = useState<TitleDifficulty>("MAS");
  const [plate, setPlate] = useState<TitlePlate>("SPIRIT");
  const [failedPreview, setFailedPreview] = useState<string>();
  const version = versions.includes(selectedVersion) ? selectedVersion : versions[0] ?? "";
  const { groups, earned } = useMemo(() => buildTitleProgress(catalog, scores, version, plate), [catalog, scores, version, plate]);
  const selectedGroup = groups.find(group => group.difficulty === difficulty);
  const constantGroups = useMemo(() => selectedGroup ? groupTitleChartsByConstant(selectedGroup.entries) : [], [selectedGroup]);
  const preview = getOfficialTitlePreview(version, plate);

  return <CollapsibleSection id="titles-title" index="06" title="称号" className="constant-table-section title-section">
    <div className="constant-table-filters" aria-label="称号筛选">
      <label><span>难度</span><select aria-label="称号难度" value={difficulty}
        onChange={event => setDifficulty(event.target.value as TitleDifficulty)}>
        {TITLE_DIFFICULTIES.map(value => <option key={value} value={value}>{value} {difficultyLabels[value]}</option>)}
      </select></label>
      <label><span>版本</span><select aria-label="称号版本" value={version} disabled={!versions.length}
        onChange={event => setSelectedVersion(event.target.value)}>
        {versions.map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label><span>牌子</span><select aria-label="称号牌子" value={plate}
        onChange={event => setPlate(event.target.value as TitlePlate)}>
        {TITLE_PLATES.map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
    </div>
    <div className="constant-table-results" aria-label="称号进度">
      {version && <div className="title-plate" data-earned={earned} role="status">
        {preview && failedPreview !== preview.url
          ? <img className="title-plate-preview" key={preview.url} src={preview.url} alt={preview.name}
            width={304} height={37} loading="lazy" decoding="async" referrerPolicy="no-referrer"
            onError={() => setFailedPreview(preview.url)} />
          : <strong className="title-plate-name">{preview?.name ?? `${plate} OF ${version}`}</strong>}
        <span className="title-plate-requirement">{TITLE_REQUIREMENTS[plate]}</span>
        <span className="title-plate-state">{earned ? "称号已达成" : "称号未达成"}</span>
      </div>}
      {selectedGroup ? <div data-difficulty={difficulty}>
        <div className="title-difficulty-progress"><strong>{difficulty} {difficultyLabels[difficulty]}</strong>
          <span title="已达成 / 谱面总数">{selectedGroup.achieved}/{selectedGroup.entries.length}</span></div>
        {constantGroups.map(group => <div key={group.constant ?? "unknown"} className="constant-table-group" data-constant={group.constant ?? "unknown"}>
          <h3><strong>{group.constant ?? "定数未知"}</strong><span>{group.entries.length} 张</span></h3>
          <ol className="constant-table-grid" aria-label={`${difficulty} ${group.constant ?? "定数未知"} 称号谱面`}>
            {group.entries.map(({ chart, achieved }) => {
              const coverUrl = coverImageUrl(chart.coverUrl, coverRevision);
              const status = achieved ? "已达成" : "未达成";
              return <li key={chartKey(chart)} className="constant-table-card" data-chart-key={chartKey(chart)} data-achieved={achieved}
                style={{ "--constant-difficulty-color": CONSTANT_TABLE_DIFFICULTY_COLORS[chart.difficulty] } as CSSProperties}>
                <button type="button" className="constant-table-cover" aria-label={`查看歌曲详情：${chart.title}，${chart.difficulty}，${status}`}
                  title={`${chart.title} · ${chart.difficulty} · ${status}`} aria-haspopup="dialog" onClick={() => onOpenSong(chart)}>
                  <span className="constant-table-cover-placeholder" aria-hidden="true">NO COVER</span>
                  <img key={coverUrl} src={coverUrl} alt="" crossOrigin="anonymous" loading="lazy" onError={event => { event.currentTarget.style.opacity = "0"; }} />
                  {achieved && <span className="title-cover-achieved" aria-hidden="true" />}
                </button>
              </li>;
            })}
          </ol>
        </div>)}
      </div> : <p className="constant-table-empty">当前筛选下没有谱面。</p>}
    </div>
  </CollapsibleSection>;
}
