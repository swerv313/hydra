import { app } from "electron";
import { randomUUID } from "node:crypto";
import { lstat, readFile, realpath, writeFile, rename, unlink } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";

const preferencePath = () => join(app.getPath("userData"), "itch-zip-install-preference.json");
export async function validateInstallParent(value: unknown): Promise<string | undefined> {
  if (typeof value !== "string" || !isAbsolute(value) || value.length > 4096) return undefined;
  try {
    const info = await lstat(value);
    if (!info.isDirectory() || info.isSymbolicLink()) return undefined;
    const canonical = await realpath(value);
    if (relative(value,canonical) !== "") return undefined;
    return canonical;
  } catch { return undefined; }
}

export async function readInstallParent() {
  try {
    const file = preferencePath();
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 16384) return undefined;
    const data = JSON.parse(await readFile(file,"utf8")) as {version?:unknown;parent?:unknown};
    if (data.version !== 1) return undefined;
    return await validateInstallParent(data.parent);
  } catch { return undefined; }
}

export async function rememberInstallParent(parent: string) {
  const file = preferencePath();
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    const valid = await validateInstallParent(parent);
    if (!valid) return false;
    await writeFile(temp,JSON.stringify({version:1,parent:valid}),{flag:"wx"});
    await rename(temp,file);
    return true;
  } catch { return false; }
  finally { await unlink(temp).catch(()=>{}); }
}
