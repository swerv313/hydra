import { app, dialog } from "electron";
import { extractSevenZip } from "./sevenzip-install";
import { recordZipInstallation } from "./zip-uninstall";
import { scanZipExecutables, isGameExecutableCandidate } from "./zip-executable";
import { readInstallParent, rememberInstallParent, validateInstallParent } from "./zip-install-preferences";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { MAX_ZIP_ARCHIVE_BYTES, MAX_ZIP_ARCHIVE_GIB, MAX_ZIP_EXPANDED_BYTES, ZIP_EXTRACTION_TIMEOUT_MS } from "./zip-limits";
import { lstat, mkdtemp, realpath, rm } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

// Windows archive installer; ZIP retains its tested dedicated extractor. The fixed script never evaluates archive names as code.
// It creates regular files only, rejects unsafe paths and enforces expansion limits.
const EXTRACT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = [IO.Path]::GetFullPath($env:HYDRA_ZIP_DEST)
$prefix = $root.TrimEnd('\') + '\'
# Check the actual destination volume, including mounted volumes, not just a drive letter.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Diagnostics;
using System.Threading;

public static class HydraZipProgress {
  private static readonly Stopwatch Clock = Stopwatch.StartNew();
  private static long lastCheck = -100;
  private static long lastReport = -250;
  public static void Check() {
    long now = Clock.ElapsedMilliseconds;
    if (now - lastCheck < 100) return;
    lastCheck = now;
    string flag = Environment.GetEnvironmentVariable("HYDRA_ZIP_CANCEL");
    if (!String.IsNullOrEmpty(flag) && File.Exists(flag)) throw new OperationCanceledException();
  }
  public static void Report(long written, long total) {
    Check();
    long now = Clock.ElapsedMilliseconds;
    if (written != 0 && written != total && now - lastReport < 250) return;
    lastReport = now;
    Console.WriteLine("HYDRA_ZIP_PROGRESS {0} {1}", written, total);
  }
}

// Windows PowerShell's older ZIP reader can report the 32-bit sentinel
// instead of a valid ZIP64 length. Recover only that case, by reading the
// complete entry without writing files and checking its stored CRC32.
// No ordinary size mismatch is relaxed.
public static class HydraZip64Recovery {
  private static readonly uint[] Table = MakeTable();
  private static uint[] MakeTable() {
    var table = new uint[256];
    for (uint i = 0; i < table.Length; i++) {
      uint value = i;
      for (int bit = 0; bit < 8; bit++) value = (value & 1) != 0 ? 0xedb88320U ^ (value >> 1) : value >> 1;
      table[i] = value;
    }
    return table;
  }
  public static long Measure(ZipArchiveEntry entry, long remaining) {
    if (entry.Length != 4294967295L || remaining < 4294967295L) return -2;
    var flags = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
    var property = typeof(ZipArchiveEntry).GetProperty("Crc32", flags);
    var field = typeof(ZipArchiveEntry).GetField("_crc32", flags);
    object stored = property != null ? property.GetValue(entry, null) : (field != null ? field.GetValue(entry) : null);
    if (!(stored is uint)) return -3;
    uint expected = (uint)stored;
    uint crc = 0xffffffffU;
    long size = 0;
    var buffer = new byte[1024 * 1024];
    using (Stream input = entry.Open()) {
      int read;
      while ((read = input.Read(buffer, 0, buffer.Length)) != 0) {
        HydraZipProgress.Check();
        if (read > remaining - size) return -2;
        size += read;
        for (int i = 0; i < read; i++) crc = Table[(crc ^ buffer[i]) & 255] ^ (crc >> 8);
      }
    }
    // A genuine sentinel-sized entry is allowed; smaller/mismatching streams
    // are not repaired, even if their checksum happens to match.
    if (size < 4294967295L || (crc ^ 0xffffffffU) != expected) return -1;
    return size;
  }
}
// The bundled 7-Zip CLI streams only the explicitly selected file to stdout.
 // It never extracts paths itself. Hydra still creates every destination file.
public static class HydraZip7z {
  private static string Quote(string text) {
    var result = new System.Text.StringBuilder("\"");
    int slashes = 0;
    foreach (char c in text) {
      if (c == '\\') { slashes++; continue; }
      if (c == '"') result.Append('\\', slashes * 2 + 1);
      else result.Append('\\', slashes);
      result.Append(c);
      slashes = 0;
    }
    result.Append('\\', slashes * 2);
    return result.Append('"').ToString();
  }
  public static long StreamEntry(string archive, string name, string target, long cap, long remaining, long reserve, string root, long progressBase, long progressTotal) {
    string executable = Environment.GetEnvironmentVariable("HYDRA_ZIP_7Z");
    if (String.IsNullOrEmpty(executable) || !Path.IsPathRooted(executable) || !File.Exists(executable)) return -3;
    // Names were checked by the archive path preflight; -i! is a literal
    // inclusion with wildcard matching and recursion disabled.
    var info = new ProcessStartInfo(executable);
    info.Arguments = "x -tzip -so -spd -ssc -r- -bso0 -bsp0 -bse2 " + Quote("-i!" + name.Replace('/', '\\')) + " -- " + Quote(archive);
    info.UseShellExecute = false;
    info.CreateNoWindow = true;
    info.WorkingDirectory = Path.GetDirectoryName(executable);
    info.RedirectStandardOutput = true;
    info.RedirectStandardError = true;
    info.RedirectStandardInput = true;
    bool writing = !String.IsNullOrEmpty(target);
    using (var child = new Process()) {
      child.StartInfo = info;
      child.ErrorDataReceived += delegate { };
      if (!child.Start()) return -3;
      child.BeginErrorReadLine();
      child.StandardInput.Close();
      try {
        using (var watchdog = new Timer(delegate(object state) { try { if (!child.HasExited) child.Kill(); } catch {} }, null, 7200000, Timeout.Infinite))
        using (Stream output = !writing ? Stream.Null : new FileStream(target, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
          long size = 0;
          long nextCheck = 0;
          byte[] buffer = new byte[1024 * 1024];
          Stream input = child.StandardOutput.BaseStream;
          int read;
          while ((read = input.Read(buffer, 0, buffer.Length)) > 0) {
            HydraZipProgress.Check();
            if (read > cap - size) return -2;
            if (writing && size >= nextCheck) {
              ulong available, capacity, free;
              if (!HydraZipDisk.GetDiskFreeSpaceEx(root, out available, out capacity, out free)) return -4;
              if (available < (ulong)(remaining - size + reserve)) return -5;
              nextCheck = size + 256L * 1024 * 1024;
            }
            output.Write(buffer, 0, read);
            size += read;
            if (writing) HydraZipProgress.Report(progressBase + size, progressTotal);
          }
          child.WaitForExit();
          // Treat warnings as failures too: 7-Zip checks the selected entry's CRC.
          return child.ExitCode == 0 ? size : -1;
        }
      } finally {
        if (!child.HasExited) { try { child.Kill(); } catch {} }
        child.WaitForExit();
      }
    }
  }
}
public static class HydraZipDisk {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  [return: MarshalAs(UnmanagedType.Bool)]
  public static extern bool GetDiskFreeSpaceEx(string directory, out ulong available, out ulong capacity, out ulong free);
}
'@ -ReferencedAssemblies System.IO.Compression,System
function Assert-FreeSpace([long]$needed) {
  [UInt64]$available = 0
  [UInt64]$capacity = 0
  [UInt64]$free = 0
  if (![HydraZipDisk]::GetDiskFreeSpaceEx($prefix, [ref]$available, [ref]$capacity, [ref]$free)) { throw 'HYDRA_DISK_CHECK_FAILED' }
  if ($available -lt $needed) { throw 'HYDRA_DISK_FULL' }
}
$sourceStream = $null
$zip = $null
try {
  $sourceStream = [IO.File]::Open($env:HYDRA_ZIP_SOURCE,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
  [long]$archiveLimit = $env:HYDRA_ZIP_MAX_ARCHIVE
  [long]$limit = $env:HYDRA_ZIP_MAX_EXPANDED
  if ($archiveLimit -le 0 -or $limit -le 0) { throw 'Invalid extraction policy' }
  if ($sourceStream.Length -le 0) { throw 'Invalid archive length' }
  if ($sourceStream.Length -gt $archiveLimit) {
    [Console]::WriteLine(('HYDRA_ZIP_SIZE archive {0} {1}' -f $sourceStream.Length,$archiveLimit))
    throw 'HYDRA_ARCHIVE_LIMIT'
  }
  $zip = [IO.Compression.ZipArchive]::new($sourceStream,[IO.Compression.ZipArchiveMode]::Read,$true)
  if ($zip.Entries.Count -gt 50000) { throw 'Too many entries' }
  [long]$total = 0
  [long]$declared = 0
  [long]$reserve = 1GB + ([long]$zip.Entries.Count * 64KB)
  [long]$nextSpaceCheck = 256MB
  $plan = [Collections.Generic.List[object]]::new()
  $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  $buffer = New-Object byte[] 65536
  foreach ($entry in $zip.Entries) {
    [HydraZipProgress]::Check()
    $name = $entry.FullName.Replace('\','/')
    $directory = $name.EndsWith('/')
    $name = $name.TrimEnd('/')
    if (!$name -or $name.StartsWith('/')) { throw 'Unsafe archive path' }
    if ($name.Length -gt 240) { throw 'HYDRA_PATH_LENGTH' }
    foreach ($part in $name.Split('/')) {
      if (!$part -or $part -eq '.' -or $part -eq '..' -or $part -match '[<>:"|?*\x00-\x1f]' -or $part.EndsWith('.') -or $part.EndsWith(' ') -or $part -match '^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(\.|$)') { throw 'Unsafe archive path' }
    }
    # Reject Unix symlinks and other special file types, and Windows reparse points.
    $mode = ($entry.ExternalAttributes -shr 16) -band 0xF000
    if (($mode -ne 0 -and $mode -ne 0x8000 -and $mode -ne 0x4000) -or ($entry.ExternalAttributes -band 0x400)) { throw 'Special archive entry' }
    $target = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $name.Replace('/','\')))
    if (!$target.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -or !$seen.Add($target)) { throw 'Unsafe or duplicate archive entry' }
    if ($directory -and $entry.Length -ne 0) { throw 'Invalid directory entry' }
    [long]$entryLength = $entry.Length
    if ($entryLength -lt 0) { throw 'Invalid archive length' }
    $use7z = $false
    if (!$directory -and $entryLength -eq 4294967295L) {
      [long]$recovered = [HydraZip64Recovery]::Measure($entry,($limit - $declared))
      if ($recovered -eq -2) { throw 'HYDRA_EXPANSION_LIMIT' }
      if ($recovered -lt 0) {
        # Use a second, independent decoder when Windows cannot read/verify ZIP64.
        # A successful 7-Zip stream must be at least the sentinel size.
        $recovered = [HydraZip7z]::StreamEntry($env:HYDRA_ZIP_SOURCE,$name,"",($limit - $declared),0,0,$prefix,0,0)
        if ($recovered -eq -2) { throw 'HYDRA_EXPANSION_LIMIT' }
        if ($recovered -lt 4294967295L) { throw 'HYDRA_ZIP64_INTEGRITY' }
        $use7z = $true
      }
      $entryLength = $recovered
    }
    if ($entryLength -gt ($limit - $declared)) {
      [Console]::WriteLine(('HYDRA_ZIP_SIZE declared {0} {1} {2}' -f $declared,$entryLength,$limit))
      throw 'HYDRA_EXPANSION_LIMIT'
    }
    $declared = [long]($declared + $entryLength)
    $plan.Add([PSCustomObject]@{ Entry=$entry; Target=$target; Directory=$directory; Length=$entryLength; Use7z=$use7z; Name=$name })
  }
  # Entire archive and destination capacity checked before creating any extracted files.
  Assert-FreeSpace ($declared + $reserve)
  [HydraZipProgress]::Report(0,$declared)
  foreach ($item in $plan) {
    [HydraZipProgress]::Check()
    $entry = $item.Entry
    $target = $item.Target
    if ($item.Directory) { [void][IO.Directory]::CreateDirectory($target); continue }
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
    if ($item.Use7z) {
      [long]$written = [HydraZip7z]::StreamEntry($env:HYDRA_ZIP_SOURCE,$item.Name,$target,$item.Length,($declared - $total),$reserve,$prefix,$total,$declared)
      if ($written -eq -4) { throw 'HYDRA_DISK_CHECK_FAILED' }
      if ($written -eq -5) { throw 'HYDRA_DISK_FULL' }
      if ($written -ne $item.Length) { throw 'HYDRA_ZIP64_INTEGRITY' }
      $total = [long]($total + $written)
      continue
    }
    $inputStream = $entry.Open()
    try {
      $outputStream = [IO.File]::Open($target,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
      try {
        [long]$written = 0
        [long]$expected = $item.Length
        while (($read = $inputStream.Read($buffer,0,$buffer.Length)) -gt 0) {
          # Compare the next chunk against remaining bytes before writing.
          # Use Int64 for ZIP64 entry sizes and cumulative byte counts.
          if ([long]$read -gt ($expected - $written)) {
            [Console]::WriteLine(('HYDRA_ZIP_SIZE entry {0} {1}' -f ($written+[long]$read),$expected))
            throw 'Archive size mismatch'
          }
          if ([long]$read -gt ($declared - $total)) {
            [Console]::WriteLine(('HYDRA_ZIP_SIZE entry {0} {1}' -f ($total+[long]$read),$declared))
            throw 'Archive size mismatch'
          }
          if ([long]$read -gt ($limit - $total)) {
            [Console]::WriteLine(('HYDRA_ZIP_SIZE streamed {0} {1}' -f ($total+[long]$read),$limit))
            throw 'HYDRA_EXPANSION_LIMIT'
          }
          $written = [long]($written + [long]$read)
          $total = [long]($total + [long]$read)
          if ($total -ge $nextSpaceCheck) {
            Assert-FreeSpace ($declared - $total + $reserve + $read)
            $nextSpaceCheck = $total + 256MB
          }
          $outputStream.Write($buffer,0,$read)
           [HydraZipProgress]::Report($total,$declared)
        }
        if ($written -ne $expected) {
          [Console]::WriteLine(('HYDRA_ZIP_SIZE entry {0} {1}' -f $written,$expected))
          throw 'Archive size mismatch'
        }
      } finally { $outputStream.Dispose() }
    } finally { $inputStream.Dispose() }
  }
  if ($total -ne $declared) { throw 'Archive size mismatch' }
  [HydraZipProgress]::Report($total,$declared)
} catch {
  switch ($_.Exception.Message) {
    'HYDRA_DISK_FULL' { exit 23 }
    'HYDRA_DISK_CHECK_FAILED' { exit 24 }
    'HYDRA_EXPANSION_LIMIT' { exit 25 }
    'HYDRA_ARCHIVE_LIMIT' { exit 37 }
    'HYDRA_ZIP64_INTEGRITY' { exit 39 }
    'Invalid archive length' { exit 38 }
    'HYDRA_PATH_LENGTH' { exit 26 }
    'Unsafe archive path' { exit 27 }
    'Special archive entry' { exit 28 }
    'Unsafe or duplicate archive entry' { exit 29 }
    'Too many entries' { exit 30 }
    'Archive size mismatch' { exit 31 }
    'Invalid directory entry' { exit 31 }
    default {
      $e = $_.Exception
      while ($e.InnerException) { $e = $e.InnerException }
      if ($e -is [IO.PathTooLongException]) { exit 26 }
      if ($e -is [IO.InvalidDataException] -or $e -is [NotSupportedException]) { exit 32 }
      if ($e -is [UnauthorizedAccessException]) { exit 33 }
      if ($e -is [IO.IOException]) {
        $win32 = $e.HResult -band 0xffff
        if ($win32 -eq 112 -or $win32 -eq 39) { exit 23 }
        if ($win32 -eq 223 -or $win32 -eq 665) { exit 34 }
        if ($win32 -eq 206) { exit 26 }
        if ($win32 -eq 32 -or $win32 -eq 33) { exit 35 }
        exit 36
      }
      exit 1
    }
  }
} finally { if ($zip) { $zip.Dispose() }; if ($sourceStream) { $sourceStream.Dispose() } }
`;

const extractionErrors: Record<number,string> = {
  23:"Not enough free disk space for this game. Choose a larger drive and retry. The ZIP is kept.",
  24:"Could not verify free space on the installation drive. Choose a different folder and retry.",
  25:"ZIP exceeds the 100 GiB expanded-size limit.",
  37:"ZIP exceeds the 50 GiB compressed archive limit.",
  38:"ZIP has invalid length metadata. The archive may be corrupt or incompatible with the Windows extractor.",
  39:"Neither the Windows ZIP reader nor the bundled 7-Zip fallback could verify the full ZIP64 entry. The original archive was kept.",
  26:"ZIP contains a path that is too long for the Windows extractor. Try a shorter installation folder. Archive paths over 240 characters remain unsupported.",
  27:"ZIP contains a prohibited path or filename. The archive cannot be extracted safely.",
  28:"ZIP contains a symbolic link, reparse point or special file. Extraction refused.",
  29:"ZIP contains duplicate or conflicting entry names. Extraction refused.",
  30:"ZIP exceeds the 50,000-entry safety limit.",
  31:"ZIP entry size does not match its metadata. The archive may be damaged.",
  32:"ZIP is damaged, encrypted or uses an unsupported compression method.",
  33:"Windows denied access to the archive or installation folder.",
  34:"The destination filesystem cannot store an extracted file of this size. Try an NTFS drive.",
  35:"Another program has locked a file needed for extraction. Close it and retry.",
  36:"Windows reported an I/O error while reading or writing the archive. Check the drive and archive.",
};
// Accept only fixed diagnostic kinds and integer byte counts from our own extractor.
function sizeDiagnostic(output: string, code: number | null): string {
  const match = /(?:^|\r?\n)HYDRA_ZIP_SIZE (archive|declared|entry|streamed) (\d{1,20}) (\d{1,20})(?: (\d{1,20}))?(?=\r?\n|$)/.exec(output);
  if (!match) return "";
  const [,kind,first,second,third] = match;
  const format = (raw: string) => {
    const bytes = Number(raw);
    return bytes < 1024 ** 3 ? bytes.toLocaleString("en-US")+" bytes" : (bytes/1024**3).toFixed(3)+" GiB ("+bytes.toLocaleString("en-US")+" bytes)";
  };
  if (code===25 && kind==="declared" && third) return " Preflight: "+format(first)+" already declared; next entry "+format(second)+"; limit "+format(third)+".";
  if (code===25 && kind==="streamed" && !third) return " During extraction: "+format(first)+" written; limit "+format(second)+".";
  if (code===37 && kind==="archive" && !third) return " Compressed size "+format(first)+"; limit "+format(second)+".";
  if (code===31 && kind==="entry" && !third) return " Streamed "+format(first)+"; declared "+format(second)+".";
  return "";
}
class ZipExtractionError extends Error {}
type ExtractionProgress = (written: number, total: number) => void;
const cancelledMessage = "Extraction cancelled. The original archive was kept.";
async function extractZip(source: string, destination: string, onProgress?: ExtractionProgress, signal?: AbortSignal) {
  const root = process.env.SystemRoot;
  if (!root || !isAbsolute(root)) throw new Error("Windows PowerShell unavailable");
  const powershell = join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const sevenZip = app.isPackaged ? join(process.resourcesPath,"7z.exe") : join(app.getAppPath(),"binaries","7z.exe");
  const cancelDirectory = await mkdtemp(join(tmpdir(), "hydra-extract-"));
  const cancelFile = join(cancelDirectory,"cancel");
  const cancel = () => { try { writeFileSync(cancelFile,"", {flag:"w"}); } catch { /* The post-extraction abort check still prevents registration. */ } };
  signal?.addEventListener("abort",cancel,{once:true});
  if (signal?.aborted) cancel();
  try { await new Promise<void>((resolvePromise, reject) => {
    // Send the fixed script through stdin, avoiding Windows' command-line length limit.
    const decode = "& ([ScriptBlock]::Create([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd()))))";
    const child = spawn(powershell, ["-NoProfile", "-NonInteractive", "-Command", decode], {
      shell: false, windowsHide: true, stdio: ["pipe","pipe","ignore"],
      env: { ...process.env, HYDRA_ZIP_SOURCE: source, HYDRA_ZIP_DEST: destination, HYDRA_ZIP_7Z: sevenZip, HYDRA_ZIP_CANCEL: cancelFile, HYDRA_ZIP_MAX_ARCHIVE: String(MAX_ZIP_ARCHIVE_BYTES), HYDRA_ZIP_MAX_EXPANDED: String(MAX_ZIP_EXPANDED_BYTES) },
    });
    child.stdin?.on("error",()=>{});
    child.stdin?.end(Buffer.from(EXTRACT,"utf16le").toString("base64"));
    let diagnostic = "";
    let pending = "";
    child.stdout?.on("data",(chunk: Buffer)=>{
      pending += chunk.toString("utf8");
      const lines = pending.split(/\r?\n/);
      pending = (lines.pop() ?? "").slice(0,4096);
      for (const line of lines) {
        const match = /^HYDRA_ZIP_PROGRESS (\d{1,16}) (\d{1,16})$/.exec(line);
        if (match) {
          const written = Number(match[1]), total = Number(match[2]);
          if (Number.isSafeInteger(written) && Number.isSafeInteger(total) && written <= total && total <= MAX_ZIP_EXPANDED_BYTES) onProgress?.(written,total);
        } else if (diagnostic.length < 4096) diagnostic += (line+"\n").slice(0,4096-diagnostic.length);
      }
    });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, ZIP_EXTRACTION_TIMEOUT_MS);
    child.once("error", () => { clearTimeout(timer); reject(new Error("Could not start ZIP extraction")); });
    child.once("close", code => {
      clearTimeout(timer);
      if (signal?.aborted) reject(new ZipExtractionError(cancelledMessage));
      else if (timedOut) reject(new ZipExtractionError("ZIP extraction exceeded the two-hour time limit."));
      else if (code === 0) resolvePromise();
      else reject(new ZipExtractionError((extractionErrors[code ?? -1] ?? "Windows ZIP extractor failed (code " + (code ?? "terminated") + "). Check archive integrity and permissions.") + sizeDiagnostic(diagnostic,code)));
    });
  }); } finally {
    signal?.removeEventListener("abort",cancel);
    await rm(cancelDirectory,{recursive:true,force:true}).catch(()=>{});
  }
}

let busy = false;
export async function prepareItchZip(downloadedPath?: string, onPhase?: (phase: "confirming" | "extracting" | "detecting" | "registering") => void, onProgress?: ExtractionProgress, signal?: AbortSignal, update?: {parent:string;executableName:string}) {
  if (process.platform !== "win32") return { ok: false as const, message: "This archive installer currently supports Windows only." };
  if (busy) return { ok: false as const, message: "Another archive installation is running." };
  busy = true;
  let destination: string | undefined;
  let keep = false;
  try {
    let source = downloadedPath;
    if (!source) {
      const selection = await dialog.showOpenDialog({ title: "Select a downloaded itch.io game archive", properties: ["openFile"], filters: [{ name: "Game archive (ZIP, RAR, 7z)", extensions: ["zip","rar","7z"] }] });
      if (selection.canceled || selection.filePaths.length !== 1) return { ok: false as const, message: "Installation cancelled." };
      source = selection.filePaths[0];
    }
    const info = await lstat(source);
    if (!info.isFile() || info.isSymbolicLink() || ![".zip",".rar",".7z"].includes(extname(source).toLowerCase()) || info.size <= 0 || info.size > MAX_ZIP_ARCHIVE_BYTES) return { ok: false as const, message: "Choose a regular ZIP, RAR or 7z archive up to " + MAX_ZIP_ARCHIVE_GIB + " GiB." };
    onPhase?.("confirming");
    const preferenceFile = join(app.getPath("userData"), "itch-zip-install-preference.json");
    let parent = update ? await validateInstallParent(update.parent) : await readInstallParent(preferenceFile);
    if(update&&!parent)return {ok:false as const,message:"Original installation location is unavailable."};
    const detail = basename(source) + " (" + (info.size / 1024 ** 3).toFixed(2) + " GiB compressed)\nHydra will verify the expanded size and free disk space before extraction.\nOnly install files from creators you trust. Hydra will not run any executable automatically.";
    if (parent && !update) {
      const saved = await dialog.showMessageBox({ type:"question", title:"Install itch.io archive", message:"Extract to your saved installation location?", detail:parent + "\n\n" + detail, buttons:["Cancel","Extract here","Change folder"],defaultId:1,cancelId:0,noLink:true });
      if (saved.response === 0) return {ok:false as const,message:"Installation cancelled."};
      if (saved.response !== 1) parent = undefined;
    }
    if (!parent && !update) {
      const choice = await dialog.showOpenDialog({ title: "Choose the parent folder for a new game installation", properties: ["openDirectory", "createDirectory"] });
      if (choice.canceled || choice.filePaths.length !== 1) return { ok: false as const, message: "Installation cancelled." };
      parent = await realpath(choice.filePaths[0]);
      const confirmation = await dialog.showMessageBox({ type: "question", title: "Install itch.io archive", message: "Extract this archive into a new game folder?", detail:parent + "\n\n" + detail, buttons: ["Cancel", "Extract"], defaultId: 0, cancelId: 0, noLink: true });
      if (confirmation.response !== 1) return { ok: false as const, message: "Installation cancelled." };
    }
    const verifiedParent = await validateInstallParent(parent);
    if (!verifiedParent) return {ok:false as const,message:"Installation folder is unavailable or changed. Choose a valid folder and retry."};
    parent = verifiedParent;
    const slug = basename(source, extname(source)).replace(/[^a-z0-9-]+/gi, "-").slice(0, 20) || "game";
    destination = await mkdtemp(join(parent, "itch-" + slug + "-"));
    onPhase?.("extracting");
    const canonicalSource = await realpath(source);
    const extension = extname(source).toLowerCase();
    if (extension === ".zip") await extractZip(canonicalSource,destination,onProgress,signal);
    else {
      const sevenZip = app.isPackaged ? join(process.resourcesPath,"7z.exe") : join(app.getAppPath(),"binaries","7z.exe");
      try {
        await extractSevenZip(sevenZip,canonicalSource,destination,extension===".rar"?"rar":"7z",MAX_ZIP_ARCHIVE_BYTES,MAX_ZIP_EXPANDED_BYTES,ZIP_EXTRACTION_TIMEOUT_MS,onProgress,signal);
      } catch(error) {
        if (signal?.aborted) throw new ZipExtractionError(cancelledMessage);
        // Only our fixed validation errors may be shown. Native errors can
        // contain local paths; do not forward raw process output.
        const message = error instanceof Error && /^(Archive |7-Zip |Not enough free disk space|Bundled 7-Zip|Multi-part|Password-protected|Could not write extracted file)/.test(error.message) ? error.message : "Could not extract the archive. Check its integrity, free space and permissions.";
        throw new ZipExtractionError(message);
      }
    }
    if (signal?.aborted) throw new ZipExtractionError(cancelledMessage);
    onPhase?.("detecting");
    const detected = await scanZipExecutables(destination);
    let selectedPath: string | undefined;
    if(update){
      const matches=detected.candidates.filter(candidate=>basename(candidate).toLowerCase()===update.executableName.toLowerCase()&&isGameExecutableCandidate(candidate));
      const candidate=matches.length===1?matches[0]:matches.length===0?detected.suggested:null;
      if(!candidate)return {ok:false as const,message:"The update has no uniquely identifiable executable. Existing game is unchanged."};
      selectedPath=join(destination,candidate);
    } else if (detected.suggested) {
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
    if(signal?.aborted)return {ok:false as const,message:cancelledMessage};
    if(!update)keep = true;
    onPhase?.("registering");
    await recordZipInstallation(root, executable, basename(source));
    keep = true;
    if(!update)await rememberInstallParent(preferenceFile, parent);
    return { ok: true as const, message: "Game extracted. Ready to register in Hydra.", executablePath: resolve(executable), title: basename(source, extname(source)).slice(0, 200), archiveName:basename(source) };
  } catch (error) {
    const safe = signal?.aborted ? cancelledMessage : error instanceof ZipExtractionError ? error.message : "Could not install this archive. Check available disk space, archive integrity and permissions.";
    return {ok:false as const,message:safe};
  }
  finally { if (destination && !keep) await rm(destination, { recursive: true, force: true }).catch(() => {}); busy = false; }
}
