import type { Difficulty, SingleRating } from "../types";

export const B30_SIZE = 30;

export type RankedScore = SingleRating & {
  difficulty: Extract<Difficulty, "EXP" | "MAS" | "ULT">;
  constant: number;
  rating: number;
};

export function chartKey(record: Pick<SingleRating, "id" | "difficulty">): string {
  return `${record.id}:${record.difficulty}`;
}

export function isRankedScore(record: SingleRating): record is RankedScore {
  const { difficulty, constant, rating } = record;
  return (difficulty === "EXP" || difficulty === "MAS" || difficulty === "ULT")
    && constant !== null && constant >= 13 && rating !== null;
}

export function compareRatings(left: RankedScore, right: RankedScore): number {
  return (
    right.rating - left.rating ||
    right.score - left.score ||
    right.constant - left.constant ||
    left.title.localeCompare(right.title, "zh-CN") ||
    chartKey(left).localeCompare(chartKey(right))
  );
}

export function rankScores(scores: Iterable<SingleRating>): RankedScore[] {
  return Array.from(scores).filter(isRankedScore).sort(compareRatings);
}

export function getB30(scores: Iterable<SingleRating>): RankedScore[] {
  return rankScores(scores).slice(0, B30_SIZE);
}

export function getB30Summary(scores: Iterable<SingleRating>): {
  count: number;
  average: number;
} {
  const b30 = getB30(scores);
  const ratingSum = b30.reduce((sum, record) => sum + record.rating, 0);
  return {
    count: b30.length,
    average: ratingSum / B30_SIZE,
  };
}
