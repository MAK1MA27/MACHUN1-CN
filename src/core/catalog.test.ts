import { describe, expect, it } from "vitest";
import { catalog, catalogByKey, CATALOG_DATE, CATALOG_VERSION, validateCatalog } from "./catalog";
import detailData from "../data/song-chart-details.json";
import sources from "../data/catalog-sources.json";
import constantSupplement from "../data/catalog-constant-supplements.json";
import { DIFFICULTIES } from "../types";

describe("Mate catalog snapshot", () => {
  it("covers the official snapshot's five regular difficulties with unique chart keys", () => {
    const keys = new Set(catalog.map((chart) => `${chart.id}:${chart.difficulty}`));
    expect(keys.size).toBe(catalog.length);
    expect(catalog).toHaveLength(sources.coverage.expectedCharts);
    expect(sources.coverage.missingOfficialKeys).toEqual([]);
    expect(sources.coverage.retainedKeys).toEqual([]);
    expect(new Set(catalog.map((chart) => chart.difficulty))).toEqual(new Set(DIFFICULTIES));
    for (const difficulty of DIFFICULTIES) {
      const charts = catalog.filter((chart) => chart.difficulty === difficulty);
      expect(charts).toHaveLength(sources.coverage.chartsByDifficulty[difficulty]);
      expect(charts.filter((chart) => chart.constant === null)).toHaveLength(sources.coverage.unknownConstantsByDifficulty[difficulty]);
    }
    expect(catalog.every((chart) => chart.level)).toBe(true);
    expect(catalog.every((chart) => /^https:\/\/otoge-db\.net\/chunithm\/jacket\/.+\.jpg$/.test(chart.coverUrl))).toBe(true);
    expect(catalog.every((chart) => (chart.bpm === null || chart.bpm > 0) && chart.notes.total >= 0)).toBe(true);
    expect(catalog.every((chart) => [chart.notes.tap, chart.notes.hold, chart.notes.slide, chart.notes.air, chart.notes.flick].every(Number.isInteger))).toBe(true);
  });

  it("matches the audited low-level rule and each individually sourced Mate constant", () => {
    const low = catalog.filter(({ constant }) => constant !== null && constant < 10);
    expect(low).toHaveLength(4130);
    expect(low.every(({ level, constant }) => level && /^(?:[1-9]|[7-9]\+)$/.test(level)
      && constant === Number.parseInt(level, 10) + (level.endsWith("+") ? 0.5 : 0))).toBe(true);
    expect(constantSupplement.officialSnapshotSha256).toBe(sources.officialSnapshotSha256);
    for (const [key, { level, constant }] of Object.entries(constantSupplement.exactConstants.charts)) {
      expect(catalogByKey.get(key)).toMatchObject({ level, constant });
    }
    expect(sources.constantAudit).toMatchObject({ officialLevelRule: low.length, mateTable: 450 });
    expect(catalog.every(({ constant }) => constant !== null)).toBe(true);
  });

  it("retains every 13.0–13.9 bracket while covering lower constants", () => {
    expect(CATALOG_VERSION).toBe("Mate-2026-12-05-all-difficulties");
    expect(catalog.some((chart) => chart.constant !== null && chart.constant < 13)).toBe(true);
    const constants = catalog.flatMap(({ constant }) => constant !== null && constant >= 13 && constant < 14 ? [constant] : []);
    expect(new Set(constants)).toEqual(new Set([
      13, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9,
    ]));
    expect(catalogByKey.has("3058:MAS")).toBe(true);
    expect(catalogByKey.has("3059:MAS")).toBe(true);
  });

  it("adds lower difficulties for existing songs and supplements verified missing notes", () => {
    expect(catalogByKey.get("3043:EXP")).toMatchObject({
      title: "Prismatic Theory",
      constant: 13.4,
      bpm: 148,
      notes: { total: 1433, tap: 732, hold: 111, slide: 431, air: 159, flick: 0 },
    });
    expect(catalogByKey.get("3043:MAS")).toMatchObject({ constant: 14.6, bpm: 148, notes: { total: 1881 } });
    expect(catalogByKey.get("3050:MAS")).toMatchObject({ constant: 13.1, bpm: 180 });
  });

  it("keeps September 25 songs, the new ULT and October 8 photo constants with confirmed updated metadata", () => {
    for (const [id, constant] of [["3058", 13.9], ["3057", 14.6], ["3059", 13.4], ["3052", 13.1], ["3054", 13], ["3055", 15.1], ["3064", 14.1], ["3062", 14.7]] as const) {
      expect(catalogByKey.get(`${id}:MAS`)).toMatchObject({ id, difficulty: "MAS", constant, version: "MATE" });
    }
    expect(catalogByKey.get("2317:ULT")).toMatchObject({ constant: 15, version: "SUN", nickname: catalogByKey.get("2317:MAS")?.nickname });
    expect(catalogByKey.get("3055:MAS")).toMatchObject({ bpm: 168, notes: { total: 2281 } });
    expect(catalogByKey.get("3055:EXP")).toMatchObject({ constant: 12.5 });
  });

  it("adds all October 22 and 29 scoring charts including the existing song's new ULT", () => {
    const expected = [
      ["2175", "ULT", 14.5],
      ["3065", "MAS", 13.1], ["3066", "MAS", 13.3], ["3067", "MAS", 13.9], ["3068", "MAS", 14.1],
      ["3069", "EXP", 13.5], ["3069", "MAS", 15.2], ["3070", "MAS", 13], ["3071", "MAS", 14.4],
      ["3072", "MAS", 14.2], ["3073", "EXP", 13.3], ["3073", "MAS", 15],
      ["3074", "EXP", 13.6], ["3074", "MAS", 14.9], ["3075", "MAS", 14.2],
    ] as const;
    for (const [id, difficulty, constant] of expected) {
      expect(catalogByKey.get(`${id}:${difficulty}`)).toMatchObject({ id, difficulty, constant });
    }
    expect(catalogByKey.get("2175:ULT")).toMatchObject({ title: "シル・ヴ・プレジデント", version: "NEW PLUS", bpm: 176 });
    expect(catalogByKey.get("3074:MAS")).toMatchObject({ title: "Metaverse Do Be Like This", version: "MATE", genre: "VARIETY", bpm: 180 });
    expect(catalogByKey.get("3069:MAS")).toMatchObject({ bpm: 220, notes: { total: 2452 } });
    expect(catalogByKey.get("3071:MAS")).toMatchObject({ bpm: 270, notes: { total: 2063 } });
  });

  it("includes all 37 November 26 charts, including the separately confirmed ULT", () => {
    const ids = new Set(sources.snapshotUpdate.addedSongIds);
    const added = catalog.filter(({ id }) => ids.has(id));
    expect(ids.size).toBe(9);
    expect(added).toHaveLength(37);
    for (const difficulty of DIFFICULTIES) {
      expect(added.filter((chart) => chart.difficulty === difficulty)).toHaveLength(sources.snapshotUpdate.addedChartsByDifficulty[difficulty]);
    }
    expect(catalogByKey.get("3018:ADV")).toMatchObject({ level: "7+", constant: 7.5, version: "MATE" });
    expect(catalogByKey.get("3084:EXP")).toMatchObject({ level: "10+", constant: 10.8 });
    expect(catalogByKey.get("3078:ULT")).toMatchObject({ title: "星界のプレアデス", level: "15+", constant: 15.6 });
    expect(sources.coverage.additionalPublishedKeys).toEqual(["3078:ULT"]);
  });

  it("promotes verified details into the main catalog and records the reproducible source snapshot", () => {
    expect(detailData).toEqual([]);
    expect(catalogByKey.get("2175:MAS")).toMatchObject({ constant: 12.6 });
    expect(catalogByKey.get("3065:EXP")).toMatchObject({ constant: 10.2 });
    expect(catalogByKey.get("3075:EXP")).toMatchObject({ constant: 11.3 });
    expect(sources.date).toBe(CATALOG_DATE);
    expect(sources.upstreamCommit).toBe("257be6bc631b09e2d89cd51a1445af95ccd756d8");
    expect(sources.officialLiveSemanticMatch).toBe(true);
  });

  it("provides the same remote cover URL for every chart of a song", () => {
    const coversBySong = new Map<string, string>();
    for (const chart of catalog) {
      const expected = coversBySong.get(chart.id);
      if (expected) expect(chart.coverUrl).toBe(expected);
      else coversBySong.set(chart.id, chart.coverUrl);
    }
    expect(coversBySong.size).toBe(sources.coverage.chartsByDifficulty.BAS);
  });

  it("contains normalized alias lists shared by every chart of a song", () => {
    const aliasesBySong = new Map<string, string[]>();
    for (const chart of catalog) {
      const expected = aliasesBySong.get(chart.id);
      if (expected) {
        expect(chart.nickname).toEqual(expected);
      } else {
        aliasesBySong.set(chart.id, chart.nickname);
      }

      expect(chart.nickname.every((alias) => alias === alias.normalize("NFKC").trim() && alias.length > 0)).toBe(true);
      expect(new Set(chart.nickname.map((alias) => alias.toLocaleLowerCase())).size).toBe(chart.nickname.length);
    }

    const populated = [...aliasesBySong.values()].filter((aliases) => aliases.length > 0);
    const aliasCount = populated.reduce((total, aliases) => total + aliases.length, 0);
    expect(populated.length).toBeGreaterThan(450);
    expect(aliasCount).toBeGreaterThan(900);
  });

  it("provides a known genre and song debut version shared by every difficulty", () => {
    const metadataBySong = new Map<string, { genre: string; version: string }>();
    for (const chart of catalog) {
      expect(chart.genre.length).toBeGreaterThan(0);
      expect(chart.version.length).toBeGreaterThan(0);
      expect(chart.genre).not.toBe("Unknown");
      expect(chart.version).not.toBe("Unknown");
      const metadata = { genre: chart.genre, version: chart.version };
      const expected = metadataBySong.get(chart.id);
      if (expected) expect(metadata).toEqual(expected);
      else metadataBySong.set(chart.id, metadata);
    }
    expect(new Set(catalog.map((chart) => chart.genre))).toEqual(new Set([
      "POPS & ANIME", "niconico", "東方Project", "VARIETY", "イロドリミドリ", "ゲキマイ", "ORIGINAL",
    ]));
    expect(catalogByKey.get("3046:MAS")).toMatchObject({ genre: "ORIGINAL", version: "MATE" });
  });

  it("uses the confirmed X-VERSE-X debut version for the three Linked VERSE songs", () => {
    for (const [id, title] of [["2967", "YOUNITHM"], ["2999", "Melodiniq"], ["3000", "Linked Tune"]]) {
      const charts = catalog.filter(chart => chart.id === id);
      expect(charts.length).toBeGreaterThan(0);
      expect(charts.every(chart => chart.title === title && chart.version === "X-VERSE-X")).toBe(true);
    }
    expect(sources.versionAudit).toMatchObject({ remainingDifferences: 0 });
  });

  it("includes all five 2026-09-17 standard charts at their published constants", () => {
    const expected = [
      ["3044", "Knockout Ravebox", 14.1],
      ["3043", "Prismatic Theory", 14.6],
      ["3045", "アンサレステラー", 14.5],
      ["3086", "Colossus", 14.2],
      ["3046", "[IMPERIALDISORDER]", 15.3],
    ] as const;
    for (const [id, title, constant] of expected) {
      expect(catalogByKey.get(`${id}:MAS`)).toMatchObject({ id, title, constant, difficulty: "MAS" });
    }
    expect(catalogByKey.get("3043:MAS")?.bpm).toBe(148);
  });

  it("rejects invalid and duplicate chart data", () => {
    expect(() => validateCatalog([{ id: "1", title: "A", difficulty: "MAS", constant: 13.9, nickname: [], coverUrl: "http://invalid" }])).toThrow();
    const duplicate = {
      id: "1",
      title: "A",
      difficulty: "MAS",
      constant: 14,
      genre: "ORIGINAL",
      version: "AIR PLUS",
      nickname: [],
      coverUrl: "https://example.com/a.jpg",
      bpm: 180,
      notes: { total: 1000, tap: 500, hold: 100, slide: 150, air: 200, flick: 50 },
    };
    expect(() => validateCatalog([duplicate, duplicate])).toThrow("重复谱面");
    expect(validateCatalog([{ ...duplicate, constant: 13 }])).toHaveLength(1);
    expect(validateCatalog([{ ...duplicate, constant: 13.9 }])).toHaveLength(1);
    expect(validateCatalog([{ ...duplicate, constant: 12.9 }])).toHaveLength(1);
    expect(validateCatalog([{ ...duplicate, difficulty: "BAS", level: "3", constant: null }])).toHaveLength(1);
    expect(() => validateCatalog([{ ...duplicate, constant: null }])).toThrow("无效谱面");
    expect(() => validateCatalog([{ ...duplicate, level: "?" }])).toThrow("无效谱面");
    expect(() => validateCatalog([{ ...duplicate, constant: 0 }])).toThrow("无效谱面");
    expect(() => validateCatalog([{ ...duplicate, difficulty: "WE" }])).toThrow("无效谱面");
    expect(() => validateCatalog([{ ...duplicate, genre: " " }])).toThrow("无效谱面");
    expect(() => validateCatalog([{ ...duplicate, version: "" }])).toThrow("无效谱面");
  });
});
