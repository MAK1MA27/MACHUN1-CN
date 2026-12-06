import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { catalog, catalogByKey } from "../core/catalog";
import type { CatalogChart, SingleRating } from "../types";
import { SongDetailsDialog } from "./SongDetailsDialog";

describe("song details BPM", () => {
  it.each([
    { bpm: 180, expected: "180" },
    { bpm: 182.5, expected: "182.5" },
    { bpm: null, expected: "—" },
  ])("displays $expected for BPM $bpm without inventing missing data", ({ bpm, expected }) => {
    const chart = { ...catalog[0], bpm };
    const html = renderToStaticMarkup(createElement(SongDetailsDialog, {
      chart, charts: [chart], scores: {}, aliases: [], onClose: vi.fn(),
    }));

    expect(html).toContain(`<dt>BPM</dt><dd>${expected}</dd>`);
  });
});

it("shows five difficulty slots and the official level and score when a constant is unknown", () => {
  const chart: CatalogChart = { ...catalog[0], id: "unknown-release", difficulty: "BAS", level: "4", constant: null };
  const record: SingleRating = {
    id: chart.id, title: chart.title, difficulty: "BAS", constant: null, rating: null,
    score: 1_009_000, combo: "aj", source: "rin", updatedAt: "2026-11-01T00:00:00.000Z",
  };
  const html = renderToStaticMarkup(createElement(SongDetailsDialog, {
    chart, charts: [chart], scores: { [`${chart.id}:BAS`]: record }, aliases: [], onClose: vi.fn(),
  }));
  expect([...html.matchAll(/song-details-difficulty">([A-Z]+)</g)].map(match => match[1])).toEqual(["BAS", "ADV", "EXP", "MAS", "ULT"]);
  expect(html).toContain('aria-label="BAS 等级 4">Lv. 4</span>');
  expect(html).toContain('aria-label="BAS 定数">—</span>');
  expect(html).toContain('aria-label="BAS 成绩">1,009,000');
  expect(html).toContain("ALL JUSTICE");
  expect(html).toContain('aria-label="ADV 定数">/</span>');
  expect(html.match(/song-details-release-date/g)).toHaveLength(1);
  expect(html).toContain('class="song-details-release-date">上线日期 —</span>');
});

it("shows the exact constant and early release date in the Reach For The Stars ULT row", () => {
  const chart = catalogByKey.get("6:ULT")!;
  const html = renderToStaticMarkup(createElement(SongDetailsDialog, {
    chart, charts: catalog.filter(({ id }) => id === chart.id), scores: {}, aliases: [], onClose: vi.fn(),
  }));
  const ultima = html.match(/<li class="song-details-chart song-details-ult">(.*?)<\/li>/)?.[1];
  expect(ultima).toContain('aria-label="ULT 定数">13.7</span>');
  expect(ultima).toContain('<time dateTime="2024-01-25">2024-01-25</time>');
});
