import { win32 as path } from "node:path";

export const samePath = (a: string, b: string) => path.relative(a,b) === "";
export function inside(root: string, candidate: string) {
  if (!path.isAbsolute(root) || !path.isAbsolute(candidate)) return false;
  const rel = path.relative(root,candidate);
  return Boolean(rel && rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
}
export function isManagedZipRoot(root: string, executable: string) {
  return inside(root,executable) && /^itch-.+-[a-z0-9]{6}$/i.test(path.basename(root)) &&
    !samePath(path.dirname(root),root) && path.extname(executable).toLowerCase() === ".exe";
}
