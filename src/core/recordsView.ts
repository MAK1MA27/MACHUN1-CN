import { chartKey } from "./b30";
import { normalizeSearchText } from "./search";
import { SCORE_SOURCE_LABELS } from "./sources";
import type { CatalogChart, Difficulty, ScoreSource, SingleRating } from "../types";

export const RECORDS_PAGE_SIZE = 10;

// Catalog version names follow Japanese release chronology, including major revisions.
export const GAME_VERSION_ORDER = [
  "CHUNITHM", "PLUS", "AIR", "AIR PLUS", "STAR", "STAR PLUS",
  "AMAZON", "AMAZON PLUS", "CRYSTAL", "CRYSTAL PLUS", "PARADISE", "PARADISE LOST",
  "NEW", "NEW PLUS", "SUN", "SUN PLUS", "LUMINOUS", "LUMINOUS PLUS",
  "VERSE", "X-VERSE", "X-VERSE-X", "MATE",
] as const;
const gameVersionRanks = new Map<string, number>(GAME_VERSION_ORDER.map((version, index) => [version, index]));

function compareGameVersions(left: string, right: string): number {
  const leftRank = gameVersionRanks.get(left.normalize("NFKC").trim().toUpperCase()) ?? GAME_VERSION_ORDER.length;
  const rightRank = gameVersionRanks.get(right.normalize("NFKC").trim().toUpperCase()) ?? GAME_VERSION_ORDER.length;
  return leftRank - rightRank
    || left.localeCompare(right, "en")
    || (left < right ? -1 : left > right ? 1 : 0);
}

export type RecordsSort = "rating-descending" | "rating-ascending"
  | "score-descending" | "score-ascending";
export type RecordsSortField = "rating" | "score";

export interface RecordsFilters {
  query: string;
  difficulty: Difficulty | "";
  level: string;
  constant: string;
  genre: string;
  version: string;
  includeUnplayed: boolean;
  source: ScoreSource | "";
  sort: RecordsSort;
}

export const EMPTY_RECORDS_FILTERS: RecordsFilters = {
  query: "",
  difficulty: "",
  level: "",
  constant: "",
  genre: "",
  version: "",
  includeUnplayed: false,
  source: "",
  sort: "rating-descending",
};

export function cycleRecordsSort(sort: RecordsSort, field: RecordsSortField): RecordsSort {
  return sort === `${field}-descending` ? `${field}-ascending` : `${field}-descending`;
}

export interface RecordsRow {
  chart: CatalogChart;
  record: SingleRating | undefined;
}

export function getChartLevel(chart: Pick<CatalogChart, "level" | "constant">): string | null {
  if (chart.level) return chart.level;
  if (chart.constant === null) return null;
  // Old snapshots derived the level at the x.5 boundary.
  const tenths = Math.round(chart.constant * 10);
  return `${Math.floor(tenths / 10)}${tenths % 10 >= 5 ? "+" : ""}`;
}

function levelFilterGroup(level: string | null): string | null {
  return level === "16" ? "15+" : level;
}

export function getAvailableChartLevels(charts: readonly CatalogChart[], difficulty: Difficulty | "" = ""): string[] {
  const levels = new Set<string>();
  for (const chart of charts) {
    if (difficulty && chart.difficulty !== difficulty) continue;
    const level = levelFilterGroup(getChartLevel(chart));
    if (level !== null) levels.add(level);
  }
  return [...levels].sort((left, right) =>
    Number.parseInt(left) - Number.parseInt(right) || Number(left.endsWith("+")) - Number(right.endsWith("+")));
}

export function resolveChartLevelSelection(charts: readonly CatalogChart[], difficulty: Difficulty | "", level: string): string {
  const group = levelFilterGroup(level);
  return group && getAvailableChartLevels(charts, difficulty).includes(group) ? group : "";
}

type ChartFilters = Pick<RecordsFilters, "difficulty" | "level" | "genre" | "version">;

export function matchesChartFilters(chart: CatalogChart, filters: ChartFilters): boolean {
  return (!filters.difficulty || chart.difficulty === filters.difficulty)
    && (!filters.level || levelFilterGroup(getChartLevel(chart)) === levelFilterGroup(filters.level))
    && (!filters.genre || chart.genre === filters.genre)
    && (!filters.version || chart.version === filters.version);
}

export function getRecordsFilterOptions(charts: readonly CatalogChart[]): {
  levels: string[];
  constants: string[];
  genres: string[];
  versions: string[];
} {
  return {
    levels: getAvailableChartLevels(charts),
    constants: getAvailableChartConstants(charts, EMPTY_RECORDS_FILTERS),
    genres: [...new Set(charts.map((chart) => chart.genre))].sort((left, right) => left.localeCompare(right, "en")),
    versions: [...new Set(charts.map((chart) => chart.version))].sort(compareGameVersions),
  };
}

/** The constant itself is excluded so choosing one value cannot hide the others. */
export function getAvailableChartConstants(
  charts: readonly CatalogChart[],
  filters: ChartFilters,
): string[] {
  const constants = new Set<string>();
  for (const chart of charts) {
    if (chart.constant !== null && matchesChartFilters(chart, filters)) constants.add(chart.constant.toFixed(1));
  }
  return [...constants].sort((left, right) => Number(left) - Number(right));
}

export function reconcileRecordsChartFilters(charts: readonly CatalogChart[], filters: RecordsFilters): RecordsFilters {
  const level = resolveChartLevelSelection(charts, filters.difficulty, filters.level);
  const next = level === filters.level ? filters : { ...filters, level };
  return next.constant && !getAvailableChartConstants(charts, next).includes(next.constant)
    ? { ...next, constant: "" } : next;
}

function matchesSearch(row: RecordsRow, query: string, nicknameOverrides: Record<string, string[]>): boolean {
  if (!query) return true;
  const { chart, record } = row;
  const text = [
    chart.id, chart.title, chart.difficulty, ...chart.nickname,
    ...(nicknameOverrides[chart.id] ?? []),
    record ? SCORE_SOURCE_LABELS[record.source] : "未游玩",
  ].join(" ");
  return normalizeSearchText(text).includes(query);
}

function compareCatalogRows(left: RecordsRow, right: RecordsRow, sort: RecordsSort): number {
  // A missing score is not a zero score and always follows played charts.
  if (Boolean(left.record) !== Boolean(right.record)) return left.record ? -1 : 1;
  if (left.record && right.record) {
    const scoreDifference = left.record.score - right.record.score;
    const ascending = sort.endsWith("ascending");
    if (sort.startsWith("score-") && scoreDifference) return ascending ? scoreDifference : -scoreDifference;
    const { rating: leftRating } = left.record;
    const { rating: rightRating } = right.record;
    if (leftRating === null && rightRating !== null) return 1;
    if (leftRating !== null && rightRating === null) return -1;
    const ratingDifference = leftRating !== null && rightRating !== null ? leftRating - rightRating : 0;
    const difference = ratingDifference || scoreDifference;
    if (difference) return ascending ? difference : -difference;
  }
  return (right.chart.constant ?? 0) - (left.chart.constant ?? 0)
    || left.chart.title.localeCompare(right.chart.title, "zh-CN")
    || chartKey(left.chart).localeCompare(chartKey(right.chart));
}

export function buildRecordsRows(
  charts: readonly CatalogChart[],
  scores: Record<string, SingleRating>,
  nicknameOverrides: Record<string, string[]>,
  filters: RecordsFilters,
): RecordsRow[] {
  const query = normalizeSearchText(filters.query);
  return charts
    .filter((chart) => matchesChartFilters(chart, filters)
      && (!filters.constant || chart.constant?.toFixed(1) === filters.constant))
    .map((chart) => ({ chart, record: scores[chartKey(chart)] }))
    .filter((row) => (filters.source
      ? row.record?.source === filters.source
      : filters.includeUnplayed || row.record !== undefined)
      && matchesSearch(row, query, nicknameOverrides))
    .sort((left, right) => compareCatalogRows(left, right, filters.sort));
}

export function paginateRecords(rows: readonly RecordsRow[], requestedPage: number): {
  rows: RecordsRow[];
  page: number;
  pageCount: number;
  total: number;
} {
  const pageCount = Math.max(1, Math.ceil(rows.length / RECORDS_PAGE_SIZE));
  const page = Number.isFinite(requestedPage) ? Math.min(pageCount, Math.max(1, Math.floor(requestedPage))) : 1;
  const offset = (page - 1) * RECORDS_PAGE_SIZE;
  return { rows: rows.slice(offset, offset + RECORDS_PAGE_SIZE), page, pageCount, total: rows.length };
}
