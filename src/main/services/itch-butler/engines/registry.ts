import { lstat, realpath } from "node:fs/promises";
import path from "node:path";
import type {
  EngineId,
  SupportedEngine,
  Capability,
  ScanResult,
  ToolkitFailure,
  ToolkitRequest,
  ToolkitResult,
} from "../../../../shared/toolkit";

export type Installation = Readonly<{ folder: string; executable: string }>;
// Match objects stay in main. Their closure captures the validated engine layout.
type Match<K extends EngineId> = {
  engine: K;
  evidence: string;
  capabilities: readonly Capability[];
} & (K extends SupportedEngine
  ? { scan: () => Promise<Extract<ScanResult, { engine: K }>> }
  : { scan?: never });

export interface EngineAdapter<K extends EngineId> {
  detect(installation: Installation): Promise<Match<K> | ToolkitFailure | null>;
}
type RegisteredAdapter = { [K in EngineId]: EngineAdapter<K> }[EngineId];
type RegisteredMatch = { [K in EngineId]: Match<K> }[EngineId];

export function failure(
  reason: Exclude<ToolkitFailure["reason"], "unsupported">,
  message: string,
  evidence: string[] = []
): ToolkitFailure {
  return { ok: false, reason, message, evidence };
}

// The caller owns the managed receipt and transfer lock. Never accept paths via IPC.
export function createRegistry(adapters: readonly RegisteredAdapter[]) {
  return async (
    installation: Installation,
    operation: ToolkitRequest["operation"]
  ): Promise<ToolkitResult> => {
    const matches: RegisteredMatch[] = [];
    try {
      const { folder, executable } = installation;
      const relative = path.relative(folder, executable);
      if (
        !path.isAbsolute(folder) ||
        !path.isAbsolute(executable) ||
        !relative ||
        relative === ".." ||
        relative.startsWith(".." + path.sep) ||
        path.isAbsolute(relative) ||
        !(await lstat(folder)).isDirectory() ||
        path.relative(folder, await realpath(folder)) ||
        !(await lstat(executable)).isFile() ||
        path.relative(executable, await realpath(executable))
      ) {
        return failure("inaccessible", "Unsafe installation paths.");
      }
      for (const adapter of adapters) {
        const result = await adapter.detect(installation);
        if (!result) continue;
        if ("reason" in result) return result;
        matches.push(result);
      }
    } catch {
      return failure(
        "inaccessible",
        "Could not inspect this installation safely. Check the installation and try again."
      );
    }
    if (!matches.length)
      return failure(
        "unknown",
        "No supported game engine was detected. This installation may use a custom layout."
      );
    if (matches.length > 1)
      return failure(
        "ambiguous",
        "Conflicting engine evidence. No scanner was run.",
        matches.map((m) => m.evidence)
      );
    const { engine, evidence, capabilities, scan } = matches[0];
    if (!scan || !capabilities.includes("script-scan"))
      return {
        ok: false,
        reason: "unsupported",
        engine,
        message: "This engine has no supported scanner or profile tools.",
        evidence: [evidence],
      };
    if (operation === "detect")
      return { ok: true, kind: "detected", engine, evidence, capabilities };
    try {
      return await scan();
    } catch {
      return failure(
        "scan-failed",
        "Could not scan this installation safely. No files were changed."
      );
    }
  };
}
