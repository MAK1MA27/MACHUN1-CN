import { describe, expect, it } from "vitest";
import { catalogCoverFilename, coverImageUrl } from "./coverUrls";

describe("local cover URLs", () => {
  it("routes catalog JPEGs through the local cache and supports a fresh request after downloading", () => {
    const remote = "https://otoge-db.net/chunithm/jacket/ed92466dd6f9fe3c.jpg";
    expect(catalogCoverFilename(remote)).toBe("ed92466dd6f9fe3c.jpg");
    expect(coverImageUrl(remote)).toBe("/api/covers/ed92466dd6f9fe3c.jpg");
    expect(coverImageUrl(remote, 2)).toBe("/api/covers/ed92466dd6f9fe3c.jpg?v=2");
  });

  it("leaves other cover sources and formats intact", () => {
    for (const url of ["", "https://example.com/art.jpg", "https://otoge-db.net/maimai/jacket/cover.jpg", "https://otoge-db.net/chunithm/jacket/cover.png"]) {
      expect(catalogCoverFilename(url)).toBeNull();
      expect(coverImageUrl(url, 2)).toBe(url);
    }
  });
});
