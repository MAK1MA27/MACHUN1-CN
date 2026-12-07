import type { CatalogChart, SingleRating } from "../types";
import { chartKey } from "./b30";
import { getChartReleaseDate } from "./chartReleaseDates";
import { S_SCORE_MINIMUM, SSS_SCORE_MINIMUM } from "./rating";
import { getChartLevel } from "./recordsView";

export const TITLE_PLATES = ["SPIRIT", "TRIBUTE", "LEGEND"] as const;
export type TitlePlate = (typeof TITLE_PLATES)[number];

export const TITLE_DIFFICULTIES = ["MAS", "EXP", "ADV", "BAS"] as const;
export type TitleDifficulty = (typeof TITLE_DIFFICULTIES)[number];

export const TITLE_REQUIREMENTS: Record<TitlePlate, string> = {
  SPIRIT: "S 及以上",
  TRIBUTE: "SSS 及以上",
  LEGEND: "AJ",
};

interface TitleChartProgress {
  chart: CatalogChart;
  achieved: boolean;
}

function meetsTitleRequirement(record: SingleRating | undefined, plate: TitlePlate): boolean {
  if (!record) return false;
  switch (plate) {
    case "SPIRIT": return record.score >= S_SCORE_MINIMUM;
    case "TRIBUTE": return record.score >= SSS_SCORE_MINIMUM;
    case "LEGEND": return record.combo === "aj" || record.combo === "ajc";
  }
}

export function buildTitleProgress(
  charts: readonly CatalogChart[],
  scores: Readonly<Record<string, SingleRating>>,
  version: string,
  plate: TitlePlate,
) {
  const versionCharts = charts.filter(chart => chart.version === version);
  const groups = TITLE_DIFFICULTIES.map(difficulty => {
    const entries: TitleChartProgress[] = versionCharts
      .filter(chart => chart.difficulty === difficulty)
      .map(chart => ({ chart, achieved: meetsTitleRequirement(scores[chartKey(chart)], plate) }));
    return { difficulty, achieved: entries.filter(entry => entry.achieved).length, entries };
  }).filter(group => group.entries.length > 0);

  return {
    groups,
    earned: groups.length > 0 && groups.every(group => group.achieved === group.entries.length),
  };
}

export function groupTitleChartsByLevel(entries: readonly TitleChartProgress[]) {
  const groups = new Map<string | null, TitleChartProgress[]>();
  for (const entry of entries) {
    const level = getChartLevel(entry.chart);
    const group = groups.get(level);
    if (group) group.push(entry);
    else groups.set(level, [entry]);
  }

  return Array.from(groups, ([level, charts]) => ({
    level,
    entries: charts.sort((left, right) =>
      (right.chart.constant ?? 0) - (left.chart.constant ?? 0)
      || (getChartReleaseDate(left.chart) ?? "9999-12-31").localeCompare(getChartReleaseDate(right.chart) ?? "9999-12-31")
      || left.chart.id.localeCompare(right.chart.id, "en", { numeric: true })),
  })).sort((left, right) => (right.level ?? "").localeCompare(left.level ?? "", "en", { numeric: true }));
}
