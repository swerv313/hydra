import type { ComponentType, ReactNode } from "react";
import type { ScanResult, SupportedEngine } from "../../../../shared/toolkit";
import { RenpyReport } from "./renpy-toolkit";
import { SaveCopies } from "./renpy-workspace";

type EngineView = {
  name: string;
  description: string;
  render: (result: ScanResult) => ReactNode;
  Profiles?: ComponentType<{ objectId: string }>;
};

export const engineViews: Record<SupportedEngine, EngineView> = {
  renpy: {
    name: "Ren’Py",
    description:
      "Scan local source and supported packed scripts for developer-provided codes and gallery features. The toolkit does not bypass purchases or authentication.",
    render: (result) =>
      result.engine === "renpy" && <RenpyReport report={result.report} />,
    Profiles: SaveCopies,
  },
};
