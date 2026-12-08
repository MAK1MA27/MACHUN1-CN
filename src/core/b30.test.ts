import { describe, expect, it } from "vitest";
import type { SingleRating } from "../types";
import { B30_SIZE, getB30, getB30Summary } from "./b30";

function record(index: number, rating = index): SingleRating {
  return {
    id: String(index),
    title: `Song ${index}`,
    difficulty: "MAS",
    constant: 14,
    score: 1_000_000 + index,
    rating,
    updatedAt: "2026-08-03T00:00:00.000Z",
    source: "manual",
  };
}

describe("B30", () => {
  it("sorts descending and keeps exactly the best 30", () => {
    const scores = Array.from({ length: 35 }, (_, index) => record(index));
    const b30 = getB30(scores);
    expect(b30).toHaveLength(B30_SIZE);
    expect(b30[0].rating).toBe(34);
    expect(b30.at(-1)?.rating).toBe(5);
  });

  it("uses a fixed denominator of 30 for incomplete data", () => {
    const summary = getB30Summary([record(1, 15), record(2, 16)]);
    expect(summary.count).toBe(2);
    expect(summary.average).toBeCloseTo(31 / 30);
    expect(summary).not.toHaveProperty("total");
  });
});
