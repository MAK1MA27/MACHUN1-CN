export function catalogCoverFilename(url: string): string | null {
  return /^https:\/\/assets2\.lxns\.net\/chunithm\/jacket\/(\d+\.png)$/.exec(url)?.[1]
    ?? /^https:\/\/otoge-db\.net\/chunithm\/jacket\/([A-Za-z0-9_-]+\.jpg)$/.exec(url)?.[1]
    ?? null;
}

export function coverImageUrl(remoteUrl: string, revision = 0): string {
  const filename = catalogCoverFilename(remoteUrl);
  if (!filename) return remoteUrl;
  return `/api/covers/${filename}${revision ? `?v=${revision}` : ""}`;
}
