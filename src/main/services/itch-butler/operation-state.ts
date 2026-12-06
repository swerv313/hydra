export function validAction(value: unknown): value is "install" | "play" | "update" | "uninstall" {
  return value === "install" || value === "play" || value === "update" || value === "uninstall";
}
function nonnegative(value: unknown) { return typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0; }
export function parseProgress(params: Record<string, unknown>) {
  return { progress: Math.min(1, nonnegative(params.progress)), bps: nonnegative(params.bps), eta: nonnegative(params.eta) };
}
