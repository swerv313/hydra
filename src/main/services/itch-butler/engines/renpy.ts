import { locateRenpyGame } from "../renpy-layout.ts";
import { scanRenpySource } from "../renpy-source-scan.ts";
import { failure, type EngineAdapter } from "./registry.ts";
import type { ScanResult } from "../../../../shared/toolkit";

export const renpyAdapter: EngineAdapter<"renpy"> = {
  async detect({ folder, executable }) {
    const layout = await locateRenpyGame(folder, executable);
    if (!layout.ok) {
      if (layout.reason === "unknown") return null;
      return failure(
        layout.reason,
        layout.message,
        layout.reason === "ambiguous" ? ["Multiple Ren’Py layouts"] : []
      );
    }
    const detection = {
      engine: "renpy",
      evidence: layout.evidence,
      capabilities: ["script-scan", "save-profiles"],
    } as const;
    return {
      ...detection,
      async scan() {
        const report = await scanRenpySource(layout.folder);
        const diagnostics: ScanResult["diagnostics"] = [];
        if (
          report.partial ||
          report.compiledRead < report.compiled ||
          report.archivesRead < report.archives
        )
          diagnostics.push("partial");
        if (report.resultsLimited || report.traceLimited)
          diagnostics.push("limited");
        if (report.galleryDiagnostics.excludedScopes || report.compiledExcluded)
          diagnostics.push("excluded");
        return {
          ...detection,
          ok: true,
          kind: "scanned",
          report,
          diagnostics,
          message:
            report.sources || report.compiledRead
              ? "Read-only script scan complete. Candidates are not verified in-game."
              : "No readable source or supported compiled scripts found. Some packed formats may be unsupported.",
        };
      },
    };
  },
};
