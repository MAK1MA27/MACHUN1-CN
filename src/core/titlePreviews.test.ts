import { describe, expect, it } from "vitest";
import { getOfficialTitlePreview } from "./titlePreviews";

describe("official title previews", () => {
  it.each([
    ["SPIRIT", "Spirit", 8754],
    ["TRIBUTE", "Tribute", 8755],
    ["LEGEND", "Legend", 8756],
  ] as const)("maps CHUNITHM %s to its official ORIGIN image", (plate, name, id) => {
    expect(getOfficialTitlePreview("CHUNITHM", plate)).toEqual({
      name: `${name} of ORIGIN`,
      url: `https://assets2.lxns.net/chunithm/trophy/${id}.png`,
    });
  });

  it("uses ORIGIN PLUS in the official name for PLUS", () => {
    expect(getOfficialTitlePreview("PLUS", "LEGEND")).toEqual({
      name: "Legend of ORIGIN PLUS",
      url: "https://assets2.lxns.net/chunithm/trophy/8759.png",
    });
  });

  it("uses the distinct image IDs listed for VERSE", () => {
    expect(getOfficialTitlePreview("VERSE", "TRIBUTE")).toEqual({
      name: "Tribute of VERSE",
      url: "https://assets2.lxns.net/chunithm/trophy/9706.png",
    });
  });

  it("omits a preview for X-VERSE when the official list has no matching title", () => {
    expect(getOfficialTitlePreview("X-VERSE", "LEGEND")).toBeUndefined();
  });
});
