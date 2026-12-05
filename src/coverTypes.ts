export interface CoverDownloadStatus {
  state: "idle" | "downloading" | "complete";
  total: number;
  cached: number;
  failed: number;
}
