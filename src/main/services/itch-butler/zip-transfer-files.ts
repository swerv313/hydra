import fs from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export async function planZipTransfer(root: string, signal: AbortSignal) {
  const directories: string[] = [];
  const files: { relativePath: string; size: number }[] = [];
  let total = 0;
  const pending = [""];
  while (pending.length) {
    signal.throwIfAborted();
    const directory = pending.pop()!;
    for (const entry of await fs.readdir(join(root,directory),{withFileTypes:true})) {
      signal.throwIfAborted();
      const relativePath = join(directory,entry.name);
      const stat = await fs.lstat(join(root,relativePath));
      if (stat.isSymbolicLink()) throw new Error("Installation contains a link; transfer refused.");
      if (stat.isDirectory()) { directories.push(relativePath); pending.push(relativePath); }
      else if (stat.isFile()) { files.push({relativePath,size:stat.size}); total += stat.size; }
      else throw new Error("Installation contains an unsupported file.");
      if (directories.length + files.length > 100000) throw new Error("Installation contains too many files.");
    }
  }
  return {directories,files,total};
}
export async function copyZipTransfer(root: string, target: string, plan: Awaited<ReturnType<typeof planZipTransfer>>, signal: AbortSignal, progress: (copied: number) => void) {
  let copied = 0;
  for (const directory of plan.directories) {
    signal.throwIfAborted();
    await fs.mkdir(join(target,directory));
  }
  for (const file of plan.files) {
    signal.throwIfAborted();
    const src = join(root,file.relativePath);
    const dst = join(target,file.relativePath);
    const stat = await fs.lstat(src);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== file.size) throw new Error("Source file changed during transfer.");
    const meter = new Transform({transform(chunk, _encoding, callback) { copied += chunk.length; progress(copied); callback(null,chunk); }});
    await pipeline(createReadStream(src),meter,createWriteStream(dst,{flags:"wx"}),{signal});
    const after = await fs.lstat(src);
    if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.isSymbolicLink()) throw new Error("Source file changed during transfer.");
    if ((await fs.stat(dst)).size !== file.size) throw new Error("Destination size mismatch.");
  }
  signal.throwIfAborted();
  if (copied !== plan.total) throw new Error("Transfer size mismatch.");
}
