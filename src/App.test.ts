import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import App from "./App";
import type { WorkspaceSnapshot } from "./accountTypes";
import { catalog } from "./core/catalog";
import { calculateRating } from "./core/rating";
import type { CatalogChart } from "./types";

describe("workspace layout", () => {
  it("starts on BEST 30 and puts cover download and score sources inside settings", () => {
    const initial: WorkspaceSnapshot = {
      state: { schemaVersion: 2, scores: {}, nicknameOverrides: {} },
      revision: 0, legacyMigrated: true, exportNickname: "",
    };
    const html = renderToStaticMarkup(createElement(App, { initial }));
    const settings = html.match(/<dialog[^>]*id="workspace-settings"[^>]*>([\s\S]*?)<\/dialog>/)?.[1] ?? "";
    const toolbar = settings.match(/<section class="account-data-toolbar"[^>]*>([\s\S]*?)<\/section>/)?.[1] ?? "";

    expect(html).toContain('aria-controls="workspace-settings"');
    expect(settings).toContain('<h3 id="workspace-sources-title">成绩来源</h3>');
    expect(toolbar).toContain('<h3 id="account-data-title">本地数据</h3>');
    expect([...toolbar.matchAll(/<button\b[^>]*>([^<]*)<\/button>/g)].map(match => match[1]))
      .toEqual(["下载封面"]);
    expect(toolbar.indexOf("本地数据")).toBeLessThan(toolbar.indexOf("下载封面"));
    expect(html).not.toContain('退出登录');
    expect(html).toContain('aria-controls="workspace-panel-b30" aria-current="page"');
    expect(html).toMatch(/<section id="workspace-panel-b30"[^>]+ aria-labelledby="b30-title">/);
    for (const panel of ["records", "constants", "titles"]) {
      expect(html).toContain(`id="workspace-panel-${panel}" hidden=""`);
    }
  });
});

describe("workspace B30 display", () => {
  it.each([0, 12, 35])("renders the ordered 30-slot preview and image exports for %i records", (count) => {
    const eligible = catalog.filter((chart): chart is CatalogChart & { constant: number } =>
      chart.constant !== null && chart.constant >= 13 && ["EXP", "MAS", "ULT"].includes(chart.difficulty));
    const records = eligible.slice(0, count).map((chart, index) => {
      const score = 1_000_000 + index * 123;
      return {
        id: chart.id, title: chart.title, difficulty: chart.difficulty, constant: chart.constant,
        score, rating: calculateRating(score, chart.constant), source: "manual" as const, updatedAt: "2026-11-02T11:00:00Z",
      };
    });
    const initial: WorkspaceSnapshot = {
      state: { schemaVersion: 2, scores: Object.fromEntries(records.map(record => [`${record.id}:${record.difficulty}`, record])), nicknameOverrides: {} },
      revision: 0, legacyMigrated: true, exportNickname: "",
    };
    const html = renderToStaticMarkup(createElement(App, { initial }));
    const expectedRatings = records.map(record => record.rating).sort((a, b) => b - a).slice(0, 30);
    const expectedRating = (expectedRatings.reduce((sum, rating) => sum + rating, 0) / 30).toFixed(4);
    const preview = html.match(/<ol class="b30-preview"[^>]*>([\s\S]*?)<\/ol>/)?.[1] ?? "";

    expect(html).not.toContain("柱状分析");
    expect(html).toContain('aria-label="B30 分表预览"');
    expect(html).toContain(`<span>Rating</span><strong>${expectedRating}</strong>`);
    expect([...preview.matchAll(/data-rank="(\d+)"/g)].map(match => Number(match[1])))
      .toEqual(Array.from({ length: 30 }, (_, index) => index + 1));
    expect([...preview.matchAll(/class="b30-preview-rating">([^<]+)/g)].map(match => match[1]))
      .toEqual(expectedRatings.map(rating => rating.toFixed(4)));
    expect([...preview.matchAll(/，空位"\s*>/g)]).toHaveLength(30 - expectedRatings.length);
    expect([...preview.matchAll(/aria-haspopup="dialog"/g)]).toHaveLength(expectedRatings.length);
    expect(html).not.toContain("导出昵称");
    expect(html).not.toContain("导出 B30 JSON");
    expect(html).not.toContain("导出 B30 + 候选20 JSON");
    for (const label of ["导出 B30 图片", "导出 B30 + 候选20 图片", "导出 AJ B30 图片", "导出 B50 图片"]) {
      expect(html).toContain(`>${label}</button>`);
    }
  });
});
