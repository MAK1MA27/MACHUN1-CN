const CATALOG_COVER_PREFIX = "https://otoge-db.net/chunithm/jacket/";

export function catalogCoverFilename(url: string): string | null {
  if (!url.startsWith(CATALOG_COVER_PREFIX)) return null;
  const filename = url.slice(CATALOG_COVER_PREFIX.length);
  return /^[A-Za-z0-9_-]+\.jpg$/.exec(filename)?.[0] === filename ? filename : null;
}

export function coverImageUrl(remoteUrl: string, revision = 0): string {
  const filename = catalogCoverFilename(remoteUrl);
  if (!filename) return remoteUrl;
  return `/api/covers/${filename}${revision ? `?v=${revision}` : ""}`;
}
