export type SavedToolkitCode = { id: string; label: string; code: string };
export type ToolkitCodeRequest =
  | { objectId: string; action: "list" }
  | { objectId: string; action: "add"; label: string; code: string }
  | { objectId: string; action: "remove"; id: string };
export type ToolkitCodeResult =
  | { ok: true; codes: SavedToolkitCode[] }
  | { ok: false; message: string };
