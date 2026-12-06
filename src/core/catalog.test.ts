import { describe, expect, it } from "vitest";
import { catalog, catalogByKey, CATALOG_DATE, CATALOG_GAME_VERSION, CATALOG_VERSION, validateCatalog } from "./catalog";
import detailData from "../data/song-chart-details.json";
import sources from "../data/catalog-sources.json";
import { DIFFICULTIES } from "../types";

describe("落雪国服曲库", () => {
  it("覆盖五种常规难度，保留唯一谱面键和落雪曲绘地址", () => {
    expect(catalogByKey.size).toBe(catalog.length);
    expect(catalog).toHaveLength(sources.coverage.expectedCharts);
    expect(new Set(catalog.map(({ id }) => id)).size).toBe(sources.coverage.songs);
    for (const difficulty of DIFFICULTIES) {
      const charts = catalog.filter(chart => chart.difficulty === difficulty);
      expect(charts).toHaveLength(sources.coverage.chartsByDifficulty[difficulty]);
      expect(charts.filter(chart => chart.constant === null)).toHaveLength(sources.coverage.unknownConstantsByDifficulty[difficulty]);
    }
    expect(catalog.every(({ id, level, coverUrl }) => level && coverUrl === `https://assets2.lxns.net/chunithm/jacket/${id}.png`)).toBe(true);
    expect(detailData).toEqual([]);
  });

  it("保留落雪标级、定数、物量和别名", () => {
    expect(catalogByKey.get("3:MAS")).toMatchObject({
      title: "B.B.K.K.B.K.K.", level: "12+", constant: 12.5, genre: "其他游戏", version: "CHUNITHM",
      bpm: 170, nickname: ["bbkkbkk", "bk"],
    });
    expect(catalogByKey.get("6:ULT")).toMatchObject({
      level: "13+", constant: 13.7, version: "CHUNITHM", notes: { total: 1640 },
    });
    expect(catalog.some(chart => chart.version === CATALOG_GAME_VERSION)).toBe(true);
    expect(CATALOG_VERSION).toBe(`LXNS-CN-${sources.gameVersion}-${CATALOG_DATE}`);
    expect(sources.songsSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(sources.aliasesSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("排除落雪从 23000 更新到 24000 后已下架曲目的全部谱面", () => {
    // Includes the 2027 launch removals and メルティランドナイトメア from the prior release.
    const removedSongIds = new Set(["515", "921", "2481", "2483", "2490", "2491", "2492", "2494", "2495", "2496", "2497", "2498", "2508"]);
    expect(catalog.filter(chart => removedSongIds.has(chart.id))).toEqual([]);
    expect(catalogByKey.get("1066:MAS")?.title).toBe("Blazing:Storm");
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
