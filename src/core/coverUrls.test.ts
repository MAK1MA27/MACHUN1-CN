import { describe, expect, it } from "vitest";
import { catalogCoverFilename, coverImageUrl } from "./coverUrls";

describe("local cover URLs", () => {
  it("routes catalog JPEGs through the local cache and supports a fresh request after downloading", () => {
    const remote = "https://otoge-db.net/chunithm/jacket/ed92466dd6f9fe3c.jpg";
    expect(catalogCoverFilename(remote)).toBe("ed92466dd6f9fe3c.jpg");
    expect(coverImageUrl(remote)).toBe("/api/covers/ed92466dd6f9fe3c.jpg");
    expect(coverImageUrl(remote, 2)).toBe("/api/covers/ed92466dd6f9fe3c.jpg?v=2");
  });

  it("routes LXNS PNGs through the local cache by song ID", () => {
    const remote = "https://assets2.lxns.net/chunithm/jacket/3.png";
    expect(catalogCoverFilename(remote)).toBe("3.png");
    expect(coverImageUrl(remote, 2)).toBe("/api/covers/3.png?v=2");
    expect(catalogCoverFilename(`${remote}?v=2`)).toBeNull();
  });

  it("leaves other cover sources and formats intact", () => {
    for (const url of ["", "https://example.com/art.jpg", "https://otoge-db.net/maimai/jacket/cover.jpg", "https://otoge-db.net/chunithm/jacket/cover.png"]) {
      expect(catalogCoverFilename(url)).toBeNull();
      expect(coverImageUrl(url, 2)).toBe(url);
    }
  });
});
