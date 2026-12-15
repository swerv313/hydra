import { app } from "electron";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, writeFile, stat, rm, rename } from "node:fs/promises";
import { join } from "node:path";
import { BUTLER_PACKAGE, verifyArchive } from "./package-info";

const REQUIRED = ["butler.exe", "c7zip.dll", "7z.dll"];

async function complete(directory: string) {
  try {
    return (await Promise.all(REQUIRED.map(name => stat(join(directory, name))))).every(file => file.isFile() && file.size > 0);
  } catch { return false; }
}

async function downloadPackage(): Promise<Buffer> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120000);
  try {
    const response = await fetch(BUTLER_PACKAGE.url, { signal: controller.signal, redirect: "follow" });
    if (!response.ok || !response.body || !response.url.startsWith("https://")) throw new Error("Butler package download failed");
    if (Number(response.headers.get("content-length") ?? 0) > BUTLER_PACKAGE.maximumBytes) throw new Error("Butler package too large");
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let length = 0;
    try {
      while (true) {
        const item = await reader.read();
        if (item.done) break;
        length += item.value.byteLength;
        if (length > BUTLER_PACKAGE.maximumBytes) throw new Error("Butler package too large");
        chunks.push(Buffer.from(item.value));
      }
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    const bytes = Buffer.concat(chunks, length);
    if (!verifyArchive(bytes, BUTLER_PACKAGE.sha256)) throw new Error("Butler package verification failed");
    return bytes;
  } finally { clearTimeout(timeout); }
}

async function extractPackage(archive: string, directory: string) {
  // The archive is hash-pinned; use the extractor already shipped with Hydra.
  const sevenZip = join(process.resourcesPath, "7z.exe");
  if (!(await stat(sevenZip)).isFile()) throw new Error("Hydra extractor missing");
  await new Promise<void>((resolve, reject) => {
    const child = spawn(sevenZip, ["x", archive, "-o" + directory, "-y"], { shell: false, windowsHide: true, stdio: "ignore" });
    const timer = setTimeout(() => { child.kill(); reject(new Error("Butler extraction timed out")); }, 60000);
    child.once("error", () => { clearTimeout(timer); reject(new Error("Butler extraction failed")); });
    child.once("close", code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error("Butler extraction failed"));
    });
  });
}

/** Retrieves upstream's unmodified distribution, never account data. */
export async function provisionButler(allowDownload = true): Promise<string | undefined> {
  if (!app.isPackaged || process.platform !== "win32" || process.arch !== "x64") return undefined;
  const root = join(app.getPath("userData"), "itch-butler", "runtime");
  const destination = join(root, BUTLER_PACKAGE.version);
  if (await complete(destination)) return join(destination, "butler.exe");
  if (!allowDownload) return undefined;
  await mkdir(root, { recursive: true });
  const temporary = await mkdtemp(join(root, "download-"));
  try {
    const archive = join(temporary, "butler.zip");
    const extracted = join(temporary, "extracted");
    await mkdir(extracted);
    await writeFile(archive, await downloadPackage(), { flag: "wx" });
    await extractPackage(archive, extracted);
    const nested = join(extracted, "windows-amd64");
    const packageDirectory = await complete(nested) ? nested : extracted;
    if (!await complete(packageDirectory)) throw new Error("Incomplete Butler package");
    await rm(destination, { recursive: true, force: true });
    await rename(packageDirectory, destination);
    return join(destination, "butler.exe");
  } finally { await rm(temporary, { recursive: true, force: true }).catch(() => {}); }
}
