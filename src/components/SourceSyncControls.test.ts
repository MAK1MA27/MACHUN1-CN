import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SourceSyncControls, type useSourceSync } from "./SourceSyncControls";
import type { SourceConnection } from "../syncTypes";

function render(overrides: Partial<SourceConnection> = {}) {
  const controller: ReturnType<typeof useSourceSync> = {
    connection: {
      source: "lxns", status: "unbound", bound: false, identity: null,
      lastAttemptAt: null, lastSuccessAt: null, error: null, ...overrides,
    },
    pending: undefined, error: undefined, serviceError: null, loading: false,
    refresh: vi.fn(), run: vi.fn(),
  };
  return renderToStaticMarkup(createElement(SourceSyncControls, { controller }));
}

function button(markup: string, label: string): string {
  return markup.match(new RegExp(`<button[^>]*>${label}</button>`))?.[0] ?? "";
}

describe("LXNS sync controls", () => {
  it("requires a token and an active binding before sync", () => {
    const html = render();
    expect(html).toContain('type="password"');
    expect(button(html, "保存 Token")).toContain("disabled");
    expect(button(html, "同步成绩")).toContain("disabled");
    expect(button(html, "解绑")).toBe("");
  });

  it("displays the binding identity and makes sync available without showing the token", () => {
    const html = render({ status: "ready", bound: true, identity: { id: "user-1", label: "测试玩家" } });
    expect(html).toContain("测试玩家");
    expect(html).not.toContain('type="password"');
    expect(button(html, "更换 Token")).toMatch(/^<button(?![^>]*disabled)/);
    expect(button(html, "同步成绩")).toMatch(/^<button(?![^>]*disabled)/);
  });

  it("asks for a new token when authentication expires and blocks sync", () => {
    const html = render({ status: "auth_required", bound: true, error: "Token 已失效" });
    expect(html).toContain('type="password"');
    expect(html).toContain("Token 已失效");
    expect(button(html, "同步成绩")).toContain("disabled");
  });

  it("guards against overlapping operations while validating a token or syncing", () => {
    const binding = render({ status: "binding" });
    expect(button(binding, "保存 Token")).toContain("disabled");
    expect(button(binding, "同步成绩")).toContain("disabled");
    expect(button(binding, "解绑")).toContain("disabled");
    const syncing = render({ status: "syncing", bound: true });
    expect(button(syncing, "正在同步")).toContain("disabled");
    expect(button(syncing, "解绑")).toContain("disabled");
  });
});
