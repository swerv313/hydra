import type { RenpySourceReport } from "./renpy-report";

// Only engines with a scanner have a report. Detection alone grants no operations.
export interface EngineReports {
  renpy: RenpySourceReport;
}
export type SupportedEngine = keyof EngineReports;
export type EngineId = SupportedEngine | "unity";
export type Capability = "script-scan" | "save-profiles";
export type ToolkitRequest = { objectId: string; operation: "detect" | "scan" };
export type Detection = {
  engine: SupportedEngine;
  evidence: string;
  capabilities: readonly Capability[];
};
export type ToolkitFailure =
  | {
      ok: false;
      reason:
        | "unknown"
        | "ambiguous"
        | "limited"
        | "inaccessible"
        | "invalid"
        | "busy"
        | "changed"
        | "scan-failed";
      message: string;
      evidence: string[];
    }
  | {
      ok: false;
      reason: "unsupported";
      engine: EngineId;
      message: string;
      evidence: string[];
    };
export type ScanResult = {
  [K in SupportedEngine]: Detection & {
    ok: true;
    kind: "scanned";
    engine: K;
    report: EngineReports[K];
    message: string;
    diagnostics: ("partial" | "limited" | "excluded")[];
  };
}[SupportedEngine];
export type ToolkitResult =
  | ToolkitFailure
  | ScanResult
  | (Detection & { ok: true; kind: "detected" });
export type LegacyRenpyResult =
  | { ok: false; message: string }
  | { ok: true; message: string; report: RenpySourceReport };
