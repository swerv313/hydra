import { app, dialog } from "electron";
import { recordZipInstallation } from "./zip-uninstall";
import { scanZipExecutables, isGameExecutableCandidate } from "./zip-executable";
import { readInstallParent, rememberInstallParent, validateInstallParent } from "./zip-install-preferences";
import { spawn } from "node:child_process";
import { lstat, mkdtemp, realpath, rm } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

// Windows ZIP-only installer. The fixed script never evaluates archive names as code.
// It creates regular files only, rejects unsafe paths and enforces expansion limits.
const EXTRACT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = [IO.Path]::GetFullPath($env:HYDRA_ZIP_DEST)
$prefix = $root.TrimEnd('\') + '\'
$zip = [IO.Compression.ZipFile]::OpenRead($env:HYDRA_ZIP_SOURCE)
try {
  if ($zip.Entries.Count -gt 50000) { throw 'Too many entries' }
  [long]$limit = 21474836480
  [long]$total = 0
  $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  $buffer = New-Object byte[] 65536
  foreach ($entry in $zip.Entries) {
    $name = $entry.FullName.Replace('\','/')
    $directory = $name.EndsWith('/')
    $name = $name.TrimEnd('/')
    if (!$name -or $name.StartsWith('/') -or $name.Length -gt 240) { throw 'Unsafe archive path' }
    foreach ($part in $name.Split('/')) {
      if (!$part -or $part -eq '.' -or $part -eq '..' -or $part -match '[<>:"|?*\x00-\x1f]' -or $part.EndsWith('.') -or $part.EndsWith(' ') -or $part -match '^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(\.|$)') { throw 'Unsafe archive path' }
    }
    # Reject Unix symlinks and other special file types, and Windows reparse points.
    $mode = ($entry.ExternalAttributes -shr 16) -band 0xF000
    if (($mode -ne 0 -and $mode -ne 0x8000 -and $mode -ne 0x4000) -or ($entry.ExternalAttributes -band 0x400)) { throw 'Special archive entry' }
    $target = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $name.Replace('/','\')))
    if (!$target.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -or !$seen.Add($target)) { throw 'Unsafe or duplicate archive entry' }
    if ($directory) { [void][IO.Directory]::CreateDirectory($target); continue }
    if ($entry.Length -lt 0 -or $entry.Length -gt ($limit - $total)) { throw 'Archive expansion limit exceeded' }
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
    $inputStream = $entry.Open()
    try {
      $outputStream = [IO.File]::Open($target,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
      try {
        [long]$written = 0
        while (($read = $inputStream.Read($buffer,0,$buffer.Length)) -gt 0) {
          $written += $read
          $total += $read
          if ($written -gt $entry.Length -or $total -gt $limit) { throw 'Archive expansion limit exceeded' }
          $outputStream.Write($buffer,0,$read)
        }
        if ($written -ne $entry.Length) { throw 'Archive size mismatch' }
      } finally { $outputStream.Dispose() }
    } finally { $inputStream.Dispose() }
  }
} finally { $zip.Dispose() }
`;

async function extractZip(source: string, destination: string) {
  const root = process.env.SystemRoot;
  if (!root || !isAbsolute(root)) throw new Error("Windows PowerShell unavailable");
  const powershell = join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn(powershell, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(EXTRACT, "utf16le").toString("base64")], {
      shell: false, windowsHide: true, stdio: "ignore",
      env: { ...process.env, HYDRA_ZIP_SOURCE: source, HYDRA_ZIP_DEST: destination },
    });
    const timer = setTimeout(() => { child.kill(); }, 15 * 60 * 1000);
    child.once("error", () => { clearTimeout(timer); reject(new Error("Could not start ZIP extraction")); });
    child.once("close", code => { clearTimeout(timer); if (code === 0) resolvePromise(); else reject(new Error("ZIP extraction failed or archive is unsafe, unsupported or too large.")); });
  });
}

let busy = false;
export async function prepareItchZip(downloadedPath?: string, onPhase?: (phase: "confirming" | "extracting" | "detecting" | "registering") => void) {
  if (process.platform !== "win32") return { ok: false as const, message: "This ZIP installer currently supports Windows only." };
  if (busy) return { ok: false as const, message: "Another ZIP installation is running." };
  busy = true;
  let destination: string | undefined;
  let keep = false;
  try {
    let source = downloadedPath;
    if (!source) {
      const selection = await dialog.showOpenDialog({ title: "Select a downloaded itch.io ZIP game", properties: ["openFile"], filters: [{ name: "ZIP archive", extensions: ["zip"] }] });
      if (selection.canceled || selection.filePaths.length !== 1) return { ok: false as const, message: "Installation cancelled." };
      source = selection.filePaths[0];
    }
    const info = await lstat(source);
    if (!info.isFile() || info.isSymbolicLink() || extname(source).toLowerCase() !== ".zip" || info.size <= 0 || info.size > 10 * 1024 ** 3) return { ok: false as const, message: "Choose a regular ZIP archive under 10 GiB." };
    onPhase?.("confirming");
    const preferenceFile = join(app.getPath("userData"), "itch-zip-install-preference.json");
    let parent = await readInstallParent(preferenceFile);
    const detail = basename(source) + "\nOnly install files from creators you trust. Hydra will not run any executable automatically.";
    if (parent) {
      const saved = await dialog.showMessageBox({ type:"question", title:"Install itch.io ZIP", message:"Extract to your saved installation location?", detail:parent + "\n\n" + detail, buttons:["Cancel","Extract here","Change folder"],defaultId:1,cancelId:0,noLink:true });
      if (saved.response === 0) return {ok:false as const,message:"Installation cancelled."};
      if (saved.response !== 1) parent = undefined;
    }
    if (!parent) {
      const choice = await dialog.showOpenDialog({ title: "Choose the parent folder for a new game installation", properties: ["openDirectory", "createDirectory"] });
      if (choice.canceled || choice.filePaths.length !== 1) return { ok: false as const, message: "Installation cancelled." };
      parent = await realpath(choice.filePaths[0]);
      const confirmation = await dialog.showMessageBox({ type: "question", title: "Install itch.io ZIP", message: "Extract this archive into a new game folder?", detail:parent + "\n\n" + detail, buttons: ["Cancel", "Extract"], defaultId: 0, cancelId: 0, noLink: true });
      if (confirmation.response !== 1) return { ok: false as const, message: "Installation cancelled." };
    }
    const verifiedParent = await validateInstallParent(parent);
    if (!verifiedParent) return {ok:false as const,message:"Installation folder is unavailable or changed. Choose a valid folder and retry."};
    parent = verifiedParent;
    const slug = basename(source, extname(source)).replace(/[^a-z0-9-]+/gi, "-").slice(0, 50) || "game";
    destination = await mkdtemp(join(parent, "itch-" + slug + "-"));
    onPhase?.("extracting");
    await extractZip(await realpath(source), destination);
    onPhase?.("detecting");
    const detected = await scanZipExecutables(destination);
    let selectedPath: string | undefined;
    if (detected.suggested) {
      const choice = await dialog.showMessageBox({ type:"question",title:"Game executable detected",message:"Use the detected game executable?",detail:detected.suggested + "\nHydra will register this file but will not launch it automatically.",buttons:["Cancel","Use detected executable","Browse manually"],defaultId:1,cancelId:0,noLink:true });
      if (choice.response === 0) { keep = true; return {ok:false as const,message:"Archive extracted. Installation cancelled; files were kept."}; }
      if (choice.response === 1) selectedPath = join(destination,detected.suggested);
    } else if (detected.candidates.length > 1) {
      const plausible = detected.candidates.filter(isGameExecutableCandidate);
      const list = (plausible.length ? plausible : detected.candidates).slice(0,8).join("\n");
      const choice = await dialog.showMessageBox({ type:"question",title:"Multiple executables found",message:"Choose the correct game executable manually.",detail:list + "\n\nHydra will not guess which executable should be launched.",buttons:["Cancel","Browse"],defaultId:1,cancelId:0,noLink:true });
      if (choice.response !== 1) { keep = true; return {ok:false as const,message:"Archive extracted. Installation cancelled; files were kept."}; }
    }
    if (!selectedPath) {
      const selected = await dialog.showOpenDialog({ title: "Select the extracted game's Windows executable", defaultPath: destination, properties: ["openFile"], filters: [{ name: "Windows executable", extensions: ["exe"] }] });
      if (selected.canceled || selected.filePaths.length !== 1) {
        keep = true;
        return { ok: false as const, message: "Archive extracted. No executable selected; files were kept in the new installation folder." };
      }
      selectedPath = selected.filePaths[0];
    }
    const executable = await realpath(selectedPath);
    const root = await realpath(destination);
    const rel = relative(root, executable);
    const stat = await lstat(executable);
    if (!rel || rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel) || extname(executable).toLowerCase() !== ".exe" || !stat.isFile()) {
      keep = true;
      return { ok: false as const, message: "Choose an EXE inside the extracted game folder. Extracted files were kept." };
    }
    keep = true;
    onPhase?.("registering");
    await recordZipInstallation(root, executable);
    await rememberInstallParent(preferenceFile, parent);
    return { ok: true as const, message: "Game extracted. Ready to register in Hydra.", executablePath: resolve(executable), title: basename(source, extname(source)).slice(0, 200) };
  } catch { return { ok: false as const, message: "Could not install this ZIP. Check available disk space, archive integrity and permissions." }; }
  finally { if (destination && !keep) await rm(destination, { recursive: true, force: true }).catch(() => {}); busy = false; }
}
