import type { CatalogChart, ClearStatus, ComboStatus, FullChainStatus, ScoreAchievements, ScoreSource, SingleRating } from "../types";
import { B30_SIZE, chartKey, compareRatings, getB30, isRankedScore, rankScores, type RankedScore } from "./b30";
import { SCORE_SOURCE_LABELS } from "./sources";
import { scoreGrade } from "./rating";
import { CHAIN_LABELS, CLEAR_LABELS, COMBO_DESCRIPTIONS, mergeScoreAchievements } from "./scoreAchievements";
import { downloadBlob } from "./fileDelivery";
import { drawMateLogo, loadMateLogo } from "./exportBrand";
import { coverImageUrl } from "./coverUrls";
import { GAME_VERSION_ORDER } from "./recordsView";

export interface B30ExportSlot extends ScoreAchievements {
  rank: number;
  id: string;
  title: string;
  difficulty: RankedScore["difficulty"];
  constant: number;
  score: number;
  rating: number;
  coverUrl: string;
  source: ScoreSource;
}

export interface B30ExportV3 {
  schemaVersion: 3;
  type: "machun1-b30";
  catalogVersion: string;
  exportedAt: string;
  summary: {
    filled: number;
    average: number;
  };
  b30: Array<B30ExportSlot | null>;
}

export interface AjB30Export extends Omit<B30ExportV3, "type"> {
  type: "machun1-aj-b30";
}

export interface B50Export {
  schemaVersion: 3;
  type: "machun1-b50";
  catalogVersion: string;
  exportedAt: string;
  summary: {
    filled: number;
    average: number;
    oldFilled: number;
    newFilled: number;
    oldAverage: number;
    newAverage: number;
  };
  old30: Array<B30ExportSlot | null>;
  new20: Array<B30ExportSlot | null>;
}

const B50_OLD_VERSIONS = new Set<string>(GAME_VERSION_ORDER.slice(0, GAME_VERSION_ORDER.indexOf("MATE")));

export function createB50Export(
  scores: Iterable<SingleRating>,
  charts: Map<string, CatalogChart>,
  catalogVersion: string,
  exportedAt = new Date().toISOString(),
): B50Export {
  const known = new Map<string, RankedScore>();
  for (const record of scores) {
    if (!isRankedScore(record)) continue;
    const key = chartKey(record);
    const version = charts.get(key)?.version.normalize("NFKC").trim().toUpperCase();
    // An absent chart or unknown/future version cannot establish an OLD/NEW boundary.
    if (!version || (version !== "MATE" && !B50_OLD_VERSIONS.has(version))) continue;
    const previous = known.get(key);
    if (!previous) known.set(key, record);
    else {
      const best = compareRatings(record, previous) < 0 ? record : previous;
      known.set(key, { ...best, ...mergeScoreAchievements(previous, record) });
    }
  }
  const old: RankedScore[] = [];
  const fresh: RankedScore[] = [];
  for (const record of known.values()) {
    const version = charts.get(chartKey(record))!.version.normalize("NFKC").trim().toUpperCase();
    (version === "MATE" ? fresh : old).push(record);
  }
  const oldRanked = old.sort(compareRatings).slice(0, 30);
  const newRanked = fresh.sort(compareRatings).slice(0, 20);
  const slots = (records: RankedScore[], count: number): Array<B30ExportSlot | null> => Array.from({ length: count }, (_, index) => {
    const record = records[index];
    return record ? { rank: index + 1, id: record.id, title: record.title, difficulty: record.difficulty,
      constant: record.constant, score: record.score, rating: record.rating,
      coverUrl: charts.get(chartKey(record))!.coverUrl, source: record.source,
      ...mergeScoreAchievements(record, {}) } : null;
  });
  const oldTotal = oldRanked.reduce((sum, record) => sum + record.rating, 0);
  const newTotal = newRanked.reduce((sum, record) => sum + record.rating, 0);
  return {
    schemaVersion: 3, type: "machun1-b50", catalogVersion, exportedAt,
    summary: { filled: oldRanked.length + newRanked.length, average: (oldTotal + newTotal) / 50,
      oldFilled: oldRanked.length, newFilled: newRanked.length, oldAverage: oldTotal / 30, newAverage: newTotal / 20 },
    old30: slots(oldRanked, 30), new20: slots(newRanked, 20),
  };
}

export function createB30Export(
  scores: Iterable<SingleRating>,
  charts: Map<string, CatalogChart>,
  catalogVersion: string,
  exportedAt = new Date().toISOString(),
): B30ExportV3 {
  const ranked = getB30(scores);
  const total = ranked.reduce((sum, record) => sum + record.rating, 0);
  const b30 = Array.from({ length: B30_SIZE }, (_, index): B30ExportSlot | null => {
    const record = ranked[index];
    if (!record) return null;
    return {
      rank: index + 1,
      id: record.id,
      title: record.title,
      difficulty: record.difficulty,
      constant: record.constant,
      score: record.score,
      rating: record.rating,
      coverUrl: charts.get(chartKey(record))?.coverUrl ?? "",
      source: record.source,
      ...mergeScoreAchievements(record, {}),
    };
  });

  return {
    schemaVersion: 3,
    type: "machun1-b30",
    catalogVersion,
    exportedAt,
    summary: {
      filled: ranked.length,
      average: total / B30_SIZE,
    },
    b30,
  };
}

export function createAjB30Export(
  scores: Iterable<SingleRating>,
  charts: Map<string, CatalogChart>,
  catalogVersion: string,
  exportedAt = new Date().toISOString(),
): AjB30Export {
  const ajScores = Array.from(scores).filter((record) => record.combo === "aj" || record.combo === "ajc");
  return { ...createB30Export(ajScores, charts, catalogVersion, exportedAt), type: "machun1-aj-b30" };
}

export interface B30CandidatesExport extends B30ExportV3 {
  candidates: Array<B30ExportSlot | null>;
}

export function createB30CandidatesExport(
  scores: Iterable<SingleRating>,
  charts: Map<string, CatalogChart>,
  catalogVersion: string,
): B30CandidatesExport {
  const ranked = rankScores(scores);
  const data = createB30Export(ranked, charts, catalogVersion);
  const candidates = Array.from({ length: 20 }, (_, index): B30ExportSlot | null => {
    const record = ranked[B30_SIZE + index];
    if (!record) return null;
    return {
      rank: B30_SIZE + index + 1,
      id: record.id,
      title: record.title,
      difficulty: record.difficulty,
      constant: record.constant,
      score: record.score,
      rating: record.rating,
      coverUrl: charts.get(chartKey(record))?.coverUrl ?? "",
      source: record.source,
      ...mergeScoreAchievements(record, {}),
    };
  });
  return { ...data, candidates };
}

interface OtoB30Record {
  song_id: string;
  difficulty: number;
  music: { name: string };
  score: number;
  full_combo?: "fullcombo" | "alljustice" | "alljusticecritical";
  full_chain?: "fchain" | "fullchain2" | "fullchain";
  clear?: ClearStatus;
}

const EXPORTED_COMBO: Record<ComboStatus, NonNullable<OtoB30Record["full_combo"]>> = {
  fc: "fullcombo", aj: "alljustice", ajc: "alljusticecritical",
};
const EXPORTED_CHAIN: Record<FullChainStatus, NonNullable<OtoB30Record["full_chain"]>> = {
  fchain: "fchain", gold: "fullchain2", platinum: "fullchain",
};

export interface OtoB30Export {
  code: 0;
  data: {
    base_rating_list: OtoB30Record[];
    new_rating_list: OtoB30Record[];
    next_rating_list: OtoB30Record[];
    new_next_rating_list: OtoB30Record[];
  };
}

export function createOtoB30Export(scores: Iterable<SingleRating>, withCandidates = false): OtoB30Export {
  const levels: Record<RankedScore["difficulty"], number> = { EXP: 2, MAS: 3, ULT: 4 };
  const ranked = rankScores(scores);
  const toOtoRecord = (record: RankedScore): OtoB30Record => ({
    song_id: record.id,
    difficulty: levels[record.difficulty],
    music: { name: record.title },
    score: record.score,
    ...(record.combo ? { full_combo: EXPORTED_COMBO[record.combo] } : {}),
    ...(record.fullChain ? { full_chain: EXPORTED_CHAIN[record.fullChain] } : {}),
    ...(record.clear ? { clear: record.clear } : {}),
  });
  return {
    code: 0,
    data: {
      base_rating_list: ranked.slice(0, B30_SIZE).map(toOtoRecord),
      new_rating_list: [],
      next_rating_list: withCandidates ? ranked.slice(B30_SIZE, B30_SIZE + 20).map(toOtoRecord) : [],
      new_next_rating_list: [],
    },
  };
}

export function downloadB30Json(scores: Iterable<SingleRating>, withCandidates = false): void {
  const blob = new Blob([JSON.stringify(createOtoB30Export(scores, withCandidates), null, 2)], { type: "application/json" });
  downloadBlob(blob, withCandidates ? "b30-candidates20.json" : "b30.json");
}

const DIFFICULTY_GRADIENTS: Record<RankedScore["difficulty"], readonly [string, string]> = {
  EXP: ["#f43f5e", "#be123c"],
  MAS: ["#8b5cf6", "#5b21b6"],
  ULT: ["#27272a", "#09090b"],
};

const DIFFICULTY_LABELS: Record<RankedScore["difficulty"], string> = {
  EXP: "EXPERT",
  MAS: "MASTER",
  ULT: "ULTIMA",
};

function roundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const safeRadius = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + safeRadius, y);
  context.arcTo(x + width, y, x + width, y + height, safeRadius);
  context.arcTo(x + width, y + height, x, y + height, safeRadius);
  context.arcTo(x, y + height, x, y, safeRadius);
  context.arcTo(x, y, x + width, y, safeRadius);
  context.closePath();
}

function titleLines(
  context: CanvasRenderingContext2D,
  title: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const characters = Array.from(title);
  const lines: string[] = [];
  let current = "";

  for (let index = 0; index < characters.length; index += 1) {
    const candidate = `${current}${characters[index]}`;
    if (context.measureText(candidate).width <= maxWidth) {
      current = candidate;
      continue;
    }
    if (lines.length === maxLines - 1) {
      let finalLine = `${current}${characters.slice(index).join("")}`;
      while (finalLine && context.measureText(`${finalLine}…`).width > maxWidth) {
        finalLine = finalLine.slice(0, -1);
      }
      lines.push(`${finalLine}…`);
      return lines;
    }
    if (current) lines.push(current);
    current = characters[index];
  }

  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    const timeout = window.setTimeout(() => {
      image.src = "";
      resolve(null);
    }, 15_000);
    image.crossOrigin = "anonymous";
    image.decoding = "async";
    image.onload = () => {
      window.clearTimeout(timeout);
      resolve(image);
    };
    image.onerror = () => {
      window.clearTimeout(timeout);
      resolve(null);
    };
    image.src = coverImageUrl(url);
  });
}

async function loadCoverImages(urls: string[]): Promise<Map<string, HTMLImageElement | null>> {
  const uniqueUrls = [...new Set(urls.filter(Boolean))];
  const images = new Map<string, HTMLImageElement | null>();
  let cursor = 0;

  const worker = async () => {
    while (cursor < uniqueUrls.length) {
      const url = uniqueUrls[cursor];
      cursor += 1;
      images.set(url, await loadImage(url));
    }
  };

  await Promise.all(Array.from({ length: Math.min(6, uniqueUrls.length) }, worker));
  return images;
}

function drawCover(
  context: CanvasRenderingContext2D,
  image: HTMLImageElement | null | undefined,
  x: number,
  y: number,
  size: number,
): void {
  roundedRect(context, x, y, size, size, 8);
  context.save();
  context.clip();
  if (image) {
    const scale = Math.max(size / image.naturalWidth, size / image.naturalHeight);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    context.drawImage(image, x + (size - width) / 2, y + (size - height) / 2, width, height);
  } else {
    const fallback = context.createLinearGradient(x, y, x + size, y + size);
    fallback.addColorStop(0, "#e9edf3");
    fallback.addColorStop(1, "#d7dfe9");
    context.fillStyle = fallback;
    context.fillRect(x, y, size, size);
    context.fillStyle = "#7d9db2";
    context.font = '700 12px Inter, "PingFang SC", sans-serif';
    context.textAlign = "center";
    context.fillText("NO COVER", x + size / 2, y + size / 2 + 4);
  }
  context.restore();
}

function drawBadgeStar(
  context: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  fill: string,
): void {
  context.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = (Math.PI / 4) * i - Math.PI / 2;
    const radius = i % 2 === 0 ? outerR : innerR;
    const px = cx + Math.cos(angle) * radius;
    const py = cy + Math.sin(angle) * radius;
    if (i === 0) context.moveTo(px, py);
    else context.lineTo(px, py);
  }
  context.closePath();
  context.fillStyle = fill;
  context.fill();
}

function drawCardBadge(
  context: CanvasRenderingContext2D,
  label: string,
  x: number,
  y: number,
  width: number,
  height: number,
  color: string,
  border: string,
  background: string,
  rainbow: false | "pastel" | "vibrant" = false,
  sparkles = false,
): void {
  roundedRect(context, x, y, width, height, 6);
  if (rainbow) {
    const shimmer = context.createLinearGradient(x, y, x + width, y + height);
    const stops = rainbow === "vibrant"
      ? ([[0, "#f472b6"], [0.25, "#fbbf24"], [0.5, "#34d399"], [0.75, "#38bdf8"], [1, "#a78bfa"]] as const)
      : ([[0, "#fbcfe8"], [0.25, "#fef08a"], [0.5, "#bbf7d0"], [0.75, "#bae6fd"], [1, "#ddd6fe"]] as const);
    for (const [offset, fill] of stops) {
      shimmer.addColorStop(offset, fill);
    }
    context.fillStyle = shimmer;
  } else context.fillStyle = background;
  context.fill();
  if (sparkles) {
    context.save();
    roundedRect(context, x, y, width, height, 6);
    context.clip();
    drawBadgeStar(context, x + 9, y + 6, 4.2, 1.3, "rgba(255, 255, 255, 0.92)");
    drawBadgeStar(context, x + width - 9, y + 6, 4.2, 1.3, "rgba(255, 255, 255, 0.92)");
    drawBadgeStar(context, x + 16, y + height - 5, 3, 1, "rgba(255, 255, 255, 0.78)");
    drawBadgeStar(context, x + width - 16, y + height - 5, 3, 1, "rgba(255, 255, 255, 0.78)");
    context.restore();
  }
  roundedRect(context, x, y, width, height, 6);
  context.lineWidth = 1.25;
  context.strokeStyle = border;
  context.stroke();
  let size = 14;
  do {
    context.font = `900 ${size}px "Plus Jakarta Sans", "Noto Sans SC", "PingFang SC", sans-serif`;
    if (context.measureText(label).width <= width - 12) break;
    size--;
  } while (size > 8);
  context.fillStyle = color;
  context.textAlign = "center";
  context.fillText(label, x + width / 2, y + (height + size * 0.72) / 2);
}

const CLEAR_BADGE_COLORS: Record<ClearStatus, { text: string; border: string; background: string }> = {
  failed: { text: "#64748b", border: "#cbd5e1", background: "#f1f5f9" },
  clear: { text: "#047857", border: "#86efac", background: "#ecfdf5" },
  hard: { text: "#be123c", border: "#fda4af", background: "#fff1f2" },
  brave: { text: "#6d28d9", border: "#c4b5fd", background: "#f5f3ff" },
  absolute: { text: "#1d4ed8", border: "#93c5fd", background: "#eff6ff" },
  catastrophy: { text: "#a16207", border: "#fcd34d", background: "#fefce8" },
};

function gradeBadgeStyle(score: number): { text: string; border: string; background: string; rainbow: false | "pastel" | "vibrant"; sparkles: boolean } {
  if (score >= 1_010_000) return { text: "#0f172a", border: "#a78bfa", background: "#fbbf24", rainbow: "vibrant", sparkles: true };
  if (score >= 1_009_000) return { text: "#0f172a", border: "#93c5fd", background: "#fbbf24", rainbow: "vibrant", sparkles: false };
  if (score >= 1_007_500) return { text: "#1e293b", border: "#fde047", background: "#fef08a", rainbow: "pastel", sparkles: false };
  if (score >= 1_000_000) return { text: "#0369a1", border: "#7dd3fc", background: "#e0f2fe", rainbow: false, sparkles: false };
  if (score >= 975_000) return { text: "#6d28d9", border: "#d8b4fe", background: "#f3e8ff", rainbow: false, sparkles: false };
  return { text: "#475569", border: "#cbd5e1", background: "#f1f5f9", rainbow: false, sparkles: false };
}

function drawFilledCard(
  context: CanvasRenderingContext2D,
  slot: B30ExportSlot,
  image: HTMLImageElement | null | undefined,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  context.save();
  roundedRect(context, x, y, width, height, 12);
  context.clip();
  const [gradStart, gradEnd] = DIFFICULTY_GRADIENTS[slot.difficulty];
  const cardBg = context.createLinearGradient(x, y, x + width, y + height - 39);
  cardBg.addColorStop(0, gradStart);
  cardBg.addColorStop(1, gradEnd);
  context.fillStyle = cardBg;
  context.fillRect(x, y, width, height);

  // Subtle luminous top-right sheen
  const sheen = context.createLinearGradient(x + width * 0.4, y, x + width, y + height * 0.65);
  sheen.addColorStop(0, "rgba(255, 255, 255, 0.14)");
  sheen.addColorStop(1, "rgba(255, 255, 255, 0)");
  context.fillStyle = sheen;
  context.fillRect(x, y, width, height - 39);

  context.fillStyle = "#ffffff";
  context.fillRect(x, y + height - 39, width, 39);
  context.fillStyle = "#e2e8f0";
  context.fillRect(x, y + height - 39, width, 1);

  const sourceLabel = SCORE_SOURCE_LABELS[slot.source];
  context.font = '800 10px "Plus Jakarta Sans", "PingFang SC", sans-serif';
  const sourceWidth = context.measureText(sourceLabel).width + 16;
  roundedRect(context, x + 8, y + 6, sourceWidth, 18, 9);
  context.fillStyle = "rgba(15, 23, 42, 0.34)";
  context.fill();
  context.strokeStyle = "rgba(255, 255, 255, 0.28)";
  context.lineWidth = 1;
  context.stroke();
  context.textAlign = "left";
  context.fillStyle = "#ffffff";
  context.fillText(sourceLabel, x + 16, y + 19);
  if (slot.fullChain) {
    context.font = '800 10px "Plus Jakarta Sans", "PingFang SC", sans-serif';
    context.fillText(CHAIN_LABELS[slot.fullChain], x + sourceWidth + 24, y + 19);
  }
  context.font = '900 15px "JetBrains Mono", ui-monospace, "SFMono-Regular", monospace';
  context.textAlign = "right";
  context.fillText(`#${String(slot.rank).padStart(2, "0")}`, x + width - 10, y + 20);

  const coverSize = height - 42;
  roundedRect(context, x + 8, y + 30, coverSize + 4, coverSize + 4, 10);
  context.fillStyle = "rgba(255, 255, 255, 0.96)";
  context.fill();
  drawCover(context, image, x + 10, y + 32, coverSize);
  const contentX = x + coverSize + 24;
  const contentWidth = width - coverSize - 36;
  context.textAlign = "left";
  context.fillStyle = "#ffffff";
  context.font = '800 20px "Plus Jakarta Sans", "Noto Sans SC", "PingFang SC", sans-serif';
  context.fillText(titleLines(context, slot.title, contentWidth, 1)[0] ?? "", contentX, y + 54);
  const score = slot.score.toLocaleString("en-US");
  let scoreSize = 40;
  do {
    context.font = `900 ${scoreSize}px "JetBrains Mono", ui-monospace, "SFMono-Regular", monospace`;
    if (context.measureText(score).width <= contentWidth) break;
    scoreSize--;
  } while (scoreSize > 28);
  context.fillText(score, contentX, y + 104);
  context.fillStyle = "rgba(255, 255, 255, 0.92)";
  context.font = '800 13px "Plus Jakarta Sans", "PingFang SC", sans-serif';
  context.fillText(`${DIFFICULTY_LABELS[slot.difficulty]} ${slot.constant.toFixed(1)}`, contentX, y + 133);
  context.font = '800 12px "JetBrains Mono", ui-monospace, "SFMono-Regular", monospace';
  context.textAlign = "right";
  context.fillText(`Rating: ${slot.rating.toFixed(4)}`, x + width - 12, y + 133);

  const leftWidth = Math.floor((contentWidth - 8) * 0.62);
  const badgeY = y + height - 31;
  const lampLabel = slot.combo ? COMBO_DESCRIPTIONS[slot.combo] : slot.clear ? CLEAR_LABELS[slot.clear] : "—";
  const lampColor = slot.combo
    ? slot.combo === "fc"
      ? { text: "#047857", border: "#6ee7b7", background: "#ecfdf5" }
      : { text: "#0f172a", border: slot.combo === "ajc" ? "#a78bfa" : "#93c5fd", background: "#fbbf24" }
    : slot.clear ? CLEAR_BADGE_COLORS[slot.clear] : { text: "#64748b", border: "#cbd5e1", background: "#f1f5f9" };
  drawCardBadge(context, lampLabel, contentX, badgeY, leftWidth, 23,
    lampColor.text, lampColor.border, lampColor.background,
    slot.combo === "aj" || slot.combo === "ajc" ? "vibrant" : false,
    slot.combo === "ajc");
  const gradeStyle = gradeBadgeStyle(slot.score);
  drawCardBadge(context, scoreGrade(slot.score), contentX + leftWidth + 8, badgeY, contentWidth - leftWidth - 8, 23,
    gradeStyle.text, gradeStyle.border, gradeStyle.background, gradeStyle.rainbow, gradeStyle.sparkles);
  context.restore();
  roundedRect(context, x, y, width, height, 12);
  context.strokeStyle = "rgba(15, 23, 42, 0.14)";
  context.lineWidth = 1.25;
  context.stroke();
}

function drawEmptyCard(
  context: CanvasRenderingContext2D,
  rank: number,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  roundedRect(context, x, y, width, height, 12);
  context.fillStyle = "rgba(255, 255, 255, 0.72)";
  context.fill();
  context.strokeStyle = "#cbd5e1";
  context.lineWidth = 1.5;
  context.setLineDash([7, 7]);
  context.stroke();
  context.setLineDash([]);
  context.fillStyle = "#94a3b8";
  context.font = '800 13px "JetBrains Mono", ui-monospace, "SFMono-Regular", monospace';
  context.textAlign = "right";
  context.fillText(`#${String(rank).padStart(2, "0")}`, x + width - 12, y + 22);
  context.fillStyle = "#94a3b8";
  context.font = '800 13px "Plus Jakarta Sans", "PingFang SC", sans-serif';
  context.textAlign = "center";
  context.fillText("EMPTY SLOT", x + width / 2, y + height / 2 + 5);
}

export interface GeneratedB30Png {
  blob: Blob;
  filename: string;
  missingCovers: number;
}

export interface B30PngOptions {
  nickname?: string;
}

function exportNickname(context: CanvasRenderingContext2D, value: string | undefined, maxWidth: number): string {
  const nickname = value?.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() || "神秘游客";
  if (context.measureText(nickname).width <= maxWidth) return nickname;
  const characters = Array.from(nickname);
  while (characters.length && context.measureText(`${characters.join("")}…`).width > maxWidth) characters.pop();
  return `${characters.join("")}…`;
}

async function waitForExportFonts(): Promise<void> {
  if (!document.fonts) return;
  await new Promise<void>((resolve) => {
    const timeout = window.setTimeout(resolve, 3_000);
    const finish = () => { window.clearTimeout(timeout); resolve(); };
    document.fonts.ready.then(finish, finish);
  });
}

export async function generateB30Png(data: B30ExportV3 | B30CandidatesExport | AjB30Export | B50Export, options: B30PngOptions = {}): Promise<GeneratedB30Png> {
  await waitForExportFonts();
  const canvas = document.createElement("canvas");
  const withCandidates = "candidates" in data;
  const isB50 = data.type === "machun1-b50";
  const isAj = data.type === "machun1-aj-b30";
  const slots = isB50 ? [...data.old30, ...data.new20] : withCandidates ? [...data.b30, ...data.candidates] : data.b30;
  const columns = 5;
  const rows = Math.ceil(slots.length / columns);
  const width = 2360;
  const margin = 40;
  const columnGap = 14;
  const rowGap = 12;
  const headerHeight = 132;
  const cardHeight = 188;
  const cardWidth = (width - margin * 2 - columnGap * (columns - 1)) / columns;
  const candidateGap = withCandidates ? 64 : 0;
  const b50SectionHeight = 48;
  const b50OldTop = headerHeight + b50SectionHeight;
  const b50NewHeading = b50OldTop + cardHeight * 6 + rowGap * 5 + 24;
  const b50NewTop = b50NewHeading + b50SectionHeight;
  const height = isB50 ? b50NewTop + cardHeight * 4 + rowGap * 3 + margin
    : headerHeight + cardHeight * rows + rowGap * (rows - 1) + margin + candidateGap;
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前浏览器不支持 Canvas 图片导出");
  const [covers, logo] = await Promise.all([
    loadCoverImages(slots.flatMap((slot) => (slot?.coverUrl ? [slot.coverUrl] : []))),
    loadMateLogo(),
  ]);

  const canvasBg = context.createLinearGradient(0, 0, width, height);
  canvasBg.addColorStop(0, "#f6f8ff");
  canvasBg.addColorStop(0.5, "#f2f5fc");
  canvasBg.addColorStop(1, "#f7f4fb");
  context.fillStyle = canvasBg;
  context.fillRect(0, 0, width, height);

  // Top prismatic accent bar
  const accentBar = context.createLinearGradient(0, 0, width, 0);
  accentBar.addColorStop(0, "#4f46e5");
  accentBar.addColorStop(0.5, "#0ea5e9");
  accentBar.addColorStop(1, "#7c3aed");
  context.fillStyle = accentBar;
  context.fillRect(0, 0, width, 6);

  context.textAlign = "left";
  context.fillStyle = "#0f172a";
  const logoWidth = drawMateLogo(context, logo, margin, 20, 84);
  const nicknameX = margin + logoWidth + 28;
  const title = isB50 ? "B50" : isAj ? "AJ B30" : withCandidates ? "B30 + C20" : "B30";
  const average = data.summary.average.toFixed(4);
  context.font = '900 48px "Plus Jakarta Sans", "PingFang SC", sans-serif';
  const titleAndGapWidth = context.measureText(`${title}  `).width;
  context.font = '900 52px "JetBrains Mono", ui-monospace, "SFMono-Regular", monospace';
  const averageWidth = context.measureText(average).width;
  context.font = '800 44px "Plus Jakarta Sans", "Noto Sans SC", "PingFang SC", sans-serif';
  const nickname = exportNickname(context, options.nickname, width - margin - nicknameX - 32 - titleAndGapWidth - averageWidth);
  context.fillText(nickname, nicknameX, 85);
  const titleX = nicknameX + context.measureText(nickname).width + 32;
  context.fillStyle = isAj ? "#b45309" : "#4f46e5";
  context.font = '900 48px "Plus Jakarta Sans", "PingFang SC", sans-serif';
  context.fillText(title, titleX, 85);
  const ratingX = titleX + titleAndGapWidth;
  context.fillStyle = "#0f172a";
  context.font = '900 52px "JetBrains Mono", ui-monospace, "SFMono-Regular", monospace';
  context.fillText(average, ratingX, 85);

  if (isB50) {
    const sectionHeading = (label: string, average: number, y: number) => {
      context.save();
      context.strokeStyle = "#cbd5e1"; context.lineWidth = 2;
      context.beginPath(); context.moveTo(margin, y + 1); context.lineTo(width - margin, y + 1); context.stroke();
      context.textAlign = "left"; context.fillStyle = "#0f172a";
      context.font = '900 30px "Plus Jakarta Sans", "PingFang SC", sans-serif';
      context.fillText(label, margin, y + 34);
      const averageX = margin + context.measureText(label).width + 20;
      context.font = '800 30px "JetBrains Mono", ui-monospace, "SFMono-Regular", monospace';
      context.fillStyle = "#4f46e5"; context.fillText(average.toFixed(4), averageX, y + 34);
      context.restore();
    };
    sectionHeading("OLD 30", data.summary.oldAverage, headerHeight);
    sectionHeading("NEW 20", data.summary.newAverage, b50NewHeading);
  } else if (withCandidates) {
    const separatorY = headerHeight + (B30_SIZE / columns) * (cardHeight + rowGap) - rowGap + (rowGap + candidateGap) / 2;
    const label = "C20 · B31–B50";
    context.font = '800 16px "Plus Jakarta Sans", "PingFang SC", sans-serif';
    const labelGap = context.measureText(label).width / 2 + 24;
    context.strokeStyle = "#cbd5e1";
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(margin, separatorY);
    context.lineTo(width / 2 - labelGap, separatorY);
    context.moveTo(width / 2 + labelGap, separatorY);
    context.lineTo(width - margin, separatorY);
    context.stroke();
    context.fillStyle = "#4f46e5";
    context.textAlign = "center";
    context.fillText(label, width / 2, separatorY + 6);
  }

  slots.forEach((slot, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const x = margin + column * (cardWidth + columnGap);
    const y = isB50 ? index < 30
      ? b50OldTop + row * (cardHeight + rowGap)
      : b50NewTop + Math.floor((index - 30) / columns) * (cardHeight + rowGap)
      : headerHeight + row * (cardHeight + rowGap) + (index >= B30_SIZE ? candidateGap : 0);
    if (slot) drawFilledCard(context, slot, covers.get(slot.coverUrl), x, y, cardWidth, cardHeight);
    else drawEmptyCard(context, isB50 && index >= 30 ? index - 30 + 1 : index + 1, x, y, cardWidth, cardHeight);
  });

  try {
    const blob = await new Promise<Blob>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error(`${isB50 ? "B50" : "B30"} 图片生成超时，请重试。`)), 30_000);
      try {
        canvas.toBlob((result) => {
          window.clearTimeout(timeout);
          if (result) resolve(result);
          else reject(new Error(`${isB50 ? "B50" : "B30"} 图片生成失败`));
        }, "image/png");
      } catch (error) {
        window.clearTimeout(timeout);
        reject(error);
      }
    });

    return {
      blob,
      filename: isB50 ? `machun1-b50-${data.exportedAt.slice(0, 10)}.png`
        : `machun1-${isAj ? "aj-" : ""}b30${withCandidates ? "-candidates20" : ""}-${data.exportedAt.slice(0, 10)}.png`,
      missingCovers: [...covers.values()].filter((image) => image === null).length,
    };
  } finally {
    // Release the large backing buffer after encoding, including failed exports.
    canvas.width = 0;
    canvas.height = 0;
  }
}
