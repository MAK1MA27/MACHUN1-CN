import { describe, expect, it } from "vitest";
import type { CatalogChart, SingleRating } from "../types";
import { chartKey } from "./b30";
import { buildTitleProgress, groupTitleChartsByLevel } from "./titleProgress";

function chart(id: string, difficulty: CatalogChart["difficulty"], version = "X-VERSE"): CatalogChart {
  return {
    id, difficulty, version, title: `Song ${id}`, genre: "原创", level: "13", constant: 13,
    nickname: [], coverUrl: "https://example.test/cover.png", bpm: null,
    notes: { total: 0, tap: 0, hold: 0, slide: 0, air: 0, flick: 0 },
  };
}

function record(chart: CatalogChart, score: number, combo?: SingleRating["combo"]): SingleRating {
  const { id, title, difficulty, constant } = chart;
  return { id, title, difficulty, constant, score, rating: null, combo, source: "lxns", updatedAt: "2026-12-06T00:00:00Z" };
}

function scoreMap(...records: SingleRating[]) {
  return Object.fromEntries(records.map(score => [chartKey(score), score]));
}

describe("title progress", () => {
  it.each([
    ["SPIRIT", 975_000],
    ["TRIBUTE", 1_007_500],
  ] as const)("counts %s from its exact score threshold", (plate, minimum) => {
    const charts = [chart("1", "MAS"), chart("2", "MAS"), chart("3", "MAS")];
    const scores = scoreMap(record(charts[0], minimum), record(charts[1], minimum - 1));
    const progress = buildTitleProgress(charts, scores, "X-VERSE", plate);

    expect(progress.groups[0].entries.map(entry => entry.achieved)).toEqual([true, false, false]);
    expect(progress.groups[0].achieved).toBe(1);
    expect(progress.earned).toBe(false);
  });

  it("counts AJ and AJC for LEGEND and uses the combo marker even for a high score", () => {
    const charts = [chart("1", "MAS"), chart("2", "MAS"), chart("3", "MAS"), chart("4", "MAS")];
    const scores = scoreMap(
      record(charts[0], 1_006_700, "aj"), record(charts[1], 1_010_000, "ajc"),
      record(charts[2], 1_009_950, "fc"), record(charts[3], 1_009_900),
    );

    const progress = buildTitleProgress(charts, scores, "X-VERSE", "LEGEND");
    expect(progress.groups[0].entries.map(entry => entry.achieved)).toEqual([true, true, false, false]);
    expect(progress.groups[0].achieved).toBe(2);
  });

  it("requires the whole version across BAS through MAS and ignores ULT and other versions", () => {
    const basic = chart("1", "BAS");
    const master = chart("1", "MAS");
    const charts = [basic, master, chart("1", "ULT"), chart("2", "MAS", "VERSE")];
    const spirit = buildTitleProgress(charts, scoreMap(record(master, 975_000)), "X-VERSE", "SPIRIT");
    expect(spirit.groups.map(group => [group.difficulty, group.achieved, group.entries.length])).toEqual([
      ["MAS", 1, 1], ["BAS", 0, 1],
    ]);
    expect(spirit.earned).toBe(false);

    const all = scoreMap(record(master, 975_000), record(basic, 975_000));
    expect(buildTitleProgress(charts, all, "X-VERSE", "SPIRIT").earned).toBe(true);
    expect(buildTitleProgress(charts, all, "AIR", "SPIRIT")).toEqual({ groups: [], earned: false });
  });

  it("groups the selected difficulty by displayed level and sorts each group by descending constant", () => {
    const charts = [
      { ...chart("90010", "MAS"), level: "15", constant: 15 },
      { ...chart("90004", "MAS"), level: "15+", constant: 15.6 },
      { ...chart("90002", "MAS"), level: "15", constant: 15 },
      { ...chart("90005", "MAS"), level: "15", constant: null },
      { ...chart("90003", "MAS"), level: "15", constant: 15.4 },
      { ...chart("90006", "MAS"), level: undefined, constant: 14.7 },
      { ...chart("90007", "MAS"), level: "9+", constant: 9.5 },
      { ...chart("90008", "MAS"), level: undefined, constant: null },
      { ...chart("90009", "EXP"), level: "14", constant: 14 },
    ];
    const scores = scoreMap(record(charts[2], 975_000));
    const group = buildTitleProgress(charts, scores, "X-VERSE", "SPIRIT").groups[0];
    expect(groupTitleChartsByLevel(group.entries).map(({ level, entries }) => [
      level, entries.map(entry => entry.chart.id), entries.filter(entry => entry.achieved).length,
    ])).toEqual([
      ["15+", ["90004"], 0], ["15", ["90003", "90002", "90010", "90005"], 1],
      ["14+", ["90006"], 0], ["9+", ["90007"], 0], [null, ["90008"], 0],
    ]);
  });
});
