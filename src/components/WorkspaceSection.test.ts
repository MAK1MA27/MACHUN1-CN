import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WorkspaceSection } from "./WorkspaceSection";

describe("workspace sections", () => {
  it.each([["records-title", "全部成绩"], ["constant-table-title", "定数表"], ["titles-title", "称号"]])(
    "labels %s with a heading and displays its content directly", (id, title) => {
      const html = renderToStaticMarkup(createElement(WorkspaceSection, {
        id, title, className: "test-section", children: createElement("input", { defaultValue: "保留筛选" }),
      }));
      expect(html).toContain(`aria-labelledby="${id}"`);
      expect(html).toContain(`<h2 id="${id}" class="workspace-section-heading">${title}</h2>`);
      expect(html).toContain(`<div id="${id}-content" class="workspace-section-content">`);
      expect(html).not.toContain("<button");
      expect(html).toContain('value="保留筛选"');
    },
  );
});
