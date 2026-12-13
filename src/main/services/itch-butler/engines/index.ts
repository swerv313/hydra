import { lstat, realpath } from "node:fs/promises";
import path from "node:path";
import { createRegistry, type EngineAdapter } from "./registry.ts";
import { renpyAdapter } from "./renpy.ts";

// Detection only. Require both Windows player and executable-specific data.
const unityMarker: EngineAdapter<"unity"> = {
  async detect({ executable }) {
    const { dir, name, ext } = path.parse(executable);
    if (ext.toLowerCase() !== ".exe") return null;
    const data = path.join(dir, name + "_Data");
    try {
      for (const file of [
        path.join(dir, "UnityPlayer.dll"),
        data,
        path.join(data, "globalgamemanagers"),
      ]) {
        const stat = await lstat(file);
        if (
          (file === data ? !stat.isDirectory() : !stat.isFile()) ||
          path.relative(file, await realpath(file))
        )
          return null;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    return {
      engine: "unity",
      evidence: "Unity player and matching game data",
      capabilities: [],
    };
  },
};

export const inspectInstallation = createRegistry([renpyAdapter, unityMarker]);
