import { describe, expect, it } from "vitest";
import type { LocalState, SingleRating } from "../types";
import { EMPTY_STATE, parseLocalState, upsertHighScore, enterManualScore } from "./storage";
import { catalog } from "./catalog";
import { chartKey } from "./b30";
import { calculateChartRating } from "./rating";

function rating(score: number): SingleRating {
  return {
    id: "100",
    title: "Test Song",
    difficulty: "MAS",
    constant: 14,
    score,
    rating: 15,
    updatedAt: "2026-08-03T00:00:00.000Z",
    source: "manual",
  };
}

describe("local storage model", () => {
  it("keeps only a higher score during normal entry", () => {
    const state: LocalState = structuredClone(EMPTY_STATE);
    expect(upsertHighScore(state, rating(1_000_000))).toBe("created");
    expect(upsertHighScore(state, rating(999_999))).toBe("rejected");
    expect(upsertHighScore(state, rating(1_000_001))).toBe("updated");
    expect(state.scores["100:MAS"].score).toBe(1_000_001);
  });

  it("rejects corrupted or unsupported persisted state", () => {
    expect(() => parseLocalState("not-json")).toThrow();
    expect(() => parseLocalState(JSON.stringify({ ...EMPTY_STATE, schemaVersion: 3 }))).toThrow("版本");
    expect(() => parseLocalState(JSON.stringify({ ...EMPTY_STATE, scores: { a: { invalid: true } } }))).toThrow("成绩");
  });

  it("migrates version 1 scores to manual source", () => {
    const legacy = {
      schemaVersion: 1,
      scores: { "100:MAS": { ...rating(1_000_000), source: undefined } },
      nicknameOverrides: {},
    };
    const state = parseLocalState(JSON.stringify(legacy));
    expect(state.schemaVersion).toBe(2);
    expect(state.scores["100:MAS"].source).toBe("manual");
  });
});


describe("manual score entry", () => {
  const chart = catalog[0];
  const key = chartKey(chart);

  it("creates a score for an unplayed catalog chart and attributes it to manual entry", () => {
    const state = structuredClone(EMPTY_STATE);
    const next = enterManualScore(state, chart, "1000000");
    expect(next.scores[chartKey(chart)]).toMatchObject({
      id: chart.id, difficulty: chart.difficulty, score: 1_000_000,
      rating: calculateChartRating(1_000_000, chart.constant), source: "manual",
    });
    expect(state.scores).toEqual({});
    expect(parseLocalState(JSON.stringify(next))).toEqual(next);
  });
  it.each(["manual", "lxns"] as const)("rejects every manual overwrite of a %s score", (source) => {
    const state = enterManualScore(EMPTY_STATE, chart, "1000000");
    state.scores[key].source = source;
    const before = structuredClone(state);
    for (const input of ["999999", "1000000", "1000001"]) {
      expect(() => enterManualScore(state, chart, input)).toThrow("已有成绩");
    }
    expect(state).toEqual(before);
  });
  it.each(["", "-1", "1.5", "1e6", "1000000abc", "1010001"])("rejects invalid input %s", (input) => {
    expect(() => enterManualScore(EMPTY_STATE, chart, input)).toThrow("整数");
  });
  it.each([0, 1_010_000])("accepts the score limit %i", (score) => {
    expect(enterManualScore(EMPTY_STATE, chart, String(score)).scores[key]).toMatchObject({
      score, rating: calculateChartRating(score, chart.constant),
    });
  });
});
