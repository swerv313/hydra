export type TraceEvidence = {
  file: string;
  line: number;
  entry: string;
  target: string;
  status: "linked" | "unresolved" | "excluded";
};
export type TraceDiagnostics = {
  menuScopes: number;
  inputScopes: number;
  actionScopes: number;
  excludedScopes: number;
  unsupportedScopes: number;
  menuIndicatorFiles: number;
  outsideIndicatorFiles: number;
  uncertainIndicatorFiles: number;
};
export type CheatCandidate = {
  code: string;
  file: string;
  line: number;
  purpose: "cheat" | "gallery";
  reason: string;
  effect?: string;
  entry?: string;
};
export type GalleryReference = {
  file: string;
  line: number;
  kind: "gallery" | "replay" | "unlock";
  mechanism?: "persistent" | "seen" | "condition" | "menu";
  summary?: string;
};
export type GalleryFieldEvidence = { name: string; file: string; line: number };
export type RenpyCompatibility = {
  standardGalleryFiles: number;
  customScreenFiles: number;
  mixedGalleryFiles?: number;
  namedGalleryLabelFiles?: number;
  replayFiles: number;
  compiledGalleryFiles: number;
  rpc2Files: number;
  legacyCompiledFiles: number;
  sourceFilesFound: number;
  limitSkips: number;
  readFailures: number;
  linkedPaths: number;
  traversalLimited: boolean;
};
export type RenpySourceReport = {
  compatibility?: RenpyCompatibility;
  sources: number;
  compiled: number;
  archives: number;
  archivesRead: number;
  compiledRead: number;
  compiledExcluded?: number;
  partial: boolean;
  resultsLimited: boolean;
  saveDirectory: { values: string[]; uncertain: boolean };
  galleryFields: GalleryFieldEvidence[];
  galleryTrace: TraceEvidence[];
  galleryDiagnostics: TraceDiagnostics;
  traceLimited: boolean;
  cheats: CheatCandidate[];
  gallery: GalleryReference[];
};
