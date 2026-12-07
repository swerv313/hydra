import { lstat, readdir } from "node:fs/promises";
import { join, relative, win32 } from "node:path";

// Avoid selecting launch helpers, redistributables, installers or uninstallers.
// This is only a suggestion: a filename cannot prove that a program is a game.
export function isGameExecutableCandidate(file: string) {
  const parts = file.split(/[\\/]/);
  const name = parts.pop() ?? "";
  if (!/\.exe$/i.test(name)) return false;
  if (parts.some(part => /^(?:_?commonredist|_?redist(?:ributables)?|prerequisites?|installers?|support|crashpad|_?dependencies)$/i.test(part))) return false;
  const stem = name.replace(/\.exe$/i,"");
  return !/^(?:unins\d*|uninstall(?:er)?|setup(?:[-_ ].*)?|install(?:er)?|crash(?:report(?:er|client)?|handler)|unitycrashhandler(?:32|64)?|crashpad_handler|(?:ue4|ue5)prereqsetup.*|vcredist.*|vc_redist.*|dxsetup|directx.*setup|dotnet.*(?:setup|runtime)|(?:auto)?updater|update|repair|reporter|helper)(?:[-_ ].*)?$/i.test(stem);
}

export function chooseExecutable(candidates: readonly string[]) {
  const plausible = candidates.filter(isGameExecutableCandidate);
  return plausible.length === 1 ? plausible[0] : null;
}

export async function scanZipExecutables(root: string): Promise<{ candidates: string[]; suggested: string | null }> {
  const pending = [root];
  const candidates: string[] = [];
  let count = 0;
  // Never follow symbolic links or junctions; a bounded scan must complete
  // before making a suggestion so a partially scanned archive is not trusted.
  try {
    while (pending.length) {
      const directory = pending.pop()!;
      const children = await readdir(directory,{withFileTypes:true});
      for (const child of children) {
        if (++count > 50000) return { candidates:[], suggested:null };
        const full = join(directory,child.name);
        const info = await lstat(full);
        if (info.isSymbolicLink()) continue;
        if (info.isDirectory()) pending.push(full);
        else if (info.isFile() && win32.extname(child.name).toLowerCase() === ".exe") candidates.push(relative(root,full));
      }
    }
    candidates.sort((a,b)=>a.localeCompare(b));
    return { candidates, suggested:chooseExecutable(candidates) };
  } catch { return { candidates:[], suggested:null }; }
}
