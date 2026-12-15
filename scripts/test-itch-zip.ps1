$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$source = Get-Content src/main/services/itch-butler/zip-install.ts -Raw
$match = [regex]::Match($source, '(?s)const EXTRACT = String\.raw\x60(.*?)\x60;')
if (!$match.Success) { throw 'ZIP extractor script missing' }
$extractor = $match.Groups[1].Value
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($extractor))
$decodeCommand = '& ([ScriptBlock]::Create([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd()))))'
# Simulate a full drive without allocating huge files or altering the real production script.
$lowSpace = $extractor.Replace('if ($available -lt $needed)', 'if ($true)')
if ($lowSpace -eq $extractor) { throw 'Disk check fixture anchor missing' }
$lowSpaceEncoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($lowSpace))
Remove-Item Env:HYDRA_ZIP_7Z -ErrorAction SilentlyContinue
$env:HYDRA_ZIP_MAX_ARCHIVE = [string](50GB)
$env:HYDRA_ZIP_MAX_EXPANDED = [string](100GB)
$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$root = Join-Path $env:RUNNER_TEMP ("hydra-zip-test-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root | Out-Null
try {
  function Test-Archive($name, $entries, $success, $command = $encoded, $expectedCode = -1) {
    $archive = Join-Path $root "$name.zip"
    $dest = Join-Path $root "$name-output"
    New-Item -ItemType Directory -Path $dest | Out-Null
    $zip = [IO.Compression.ZipFile]::Open($archive, [IO.Compression.ZipArchiveMode]::Create)
    try {
      foreach ($entryName in $entries) {
        $entry = $zip.CreateEntry($entryName)
        if (!$entryName.EndsWith('/')) {
          $stream = $entry.Open()
          try { $stream.Write([byte[]](1,2,3),0,3) } finally { $stream.Dispose() }
        }
      }
    } finally { $zip.Dispose() }
    $env:HYDRA_ZIP_SOURCE = $archive
    $env:HYDRA_ZIP_DEST = $dest
    $command | & $powershell -NoProfile -NonInteractive -Command $decodeCommand
    $code = $LASTEXITCODE
    if ($success -and $code -ne 0) { throw "Expected $name to extract" }
    if (!$success -and $code -eq 0) { throw "Expected $name to be rejected" }
    if ($expectedCode -ge 0 -and $code -ne $expectedCode) { throw "Unexpected exit code $code for $name" }
    if (!$success -and @(Get-ChildItem -LiteralPath $dest -Force).Count -ne 0) { throw "Preflight allowed partial extraction for $name" }
    if ($success -and (!(Test-Path (Join-Path $dest 'game\example.exe')))) { throw 'Extracted file missing' }
  }
  Test-Archive 'valid' @('game/','game/example.exe','game/data.txt') $true
  Test-Archive 'traversal' @('../escaped.txt') $false $encoded 27
  Test-Archive 'duplicate' @('game/file.txt','GAME/FILE.TXT') $false $encoded 29
  Test-Archive 'device' @('NUL.txt') $false $encoded 27
  Test-Archive 'long-path' @((('a' * 241) + '.txt')) $false $encoded 26
  Test-Archive 'late-traversal' @('game/example.exe','../escaped.txt') $false
  Test-Archive 'low-disk-space' @('game/example.exe') $false $lowSpaceEncoded 23
  $env:HYDRA_ZIP_MAX_EXPANDED = '5'
  Test-Archive 'expanded-limit' @('game/example.exe','game/data.txt') $false $encoded 25
  $env:HYDRA_ZIP_MAX_EXPANDED = [string](100GB)
  $env:HYDRA_ZIP_MAX_ARCHIVE = '5'
  Test-Archive 'archive-limit' @('game/example.exe') $false $encoded 37
  $env:HYDRA_ZIP_MAX_ARCHIVE = [string](50GB)
  # Real ZIP64 regression: a single entry exceeds 4 GiB, so its uncompressed
  # length cannot fit in a ZIP32 size field. Compress zeros in a bounded buffer.
  Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.IO.Compression;
public static class HydraZip64Fixture {
  // Make the central directory expose the unresolved ZIP32 sentinel while
  // retaining the correct compressed length, local data and original CRC.
  // This is a deliberately malformed test archive, not a repair of user data.
  public static void MakeSentinelFixture(string archive, string output, bool corruptCrc) {
    long compressed;
    using (var input = File.OpenRead(archive))
    using (var zip = new ZipArchive(input, ZipArchiveMode.Read)) {
      compressed = zip.GetEntry("game/data.bin").CompressedLength;
    }
    var bytes = File.ReadAllBytes(archive);
    int end = bytes.Length - 22;
    if (BitConverter.ToUInt32(bytes, end) != 0x06054b50U || compressed >= uint.MaxValue) throw new InvalidDataException("Fixture layout");
    int offset = checked((int)BitConverter.ToUInt32(bytes, end + 16));
    int entries = BitConverter.ToUInt16(bytes, end + 10);
    bool patched = false;
    for (int i = 0; i < entries; i++) {
      if (BitConverter.ToUInt32(bytes, offset) != 0x02014b50U) throw new InvalidDataException("Fixture directory");
      int nameLength = BitConverter.ToUInt16(bytes, offset + 28);
      int extraLength = BitConverter.ToUInt16(bytes, offset + 30);
      int commentLength = BitConverter.ToUInt16(bytes, offset + 32);
      string name = System.Text.Encoding.UTF8.GetString(bytes, offset + 46, nameLength);
      if (name == "game/data.bin") {
        Buffer.BlockCopy(BitConverter.GetBytes((uint)compressed), 0, bytes, offset + 20, 4);
        Buffer.BlockCopy(BitConverter.GetBytes(uint.MaxValue), 0, bytes, offset + 24, 4);
        int extra = offset + 46 + nameLength;
        int extraEnd = extra + extraLength;
        while (extra + 4 <= extraEnd) {
          int length = BitConverter.ToUInt16(bytes, extra + 2);
          if (extra + 4 + length > extraEnd) throw new InvalidDataException("Fixture extra");
          if (BitConverter.ToUInt16(bytes, extra) == 1) {
            bytes[extra] = 255; bytes[extra + 1] = 255;
            patched = true;
          }
          extra += 4 + length;
        }
        if (corruptCrc) bytes[offset + 16] ^= 1;
      }
      offset += 46 + nameLength + extraLength + commentLength;
    }
    if (!patched) throw new InvalidDataException("Fixture ZIP64 field missing");
    File.WriteAllBytes(output, bytes);
  }
  public static void Create(string archive, long length) {
    using (var file = new FileStream(archive, FileMode.CreateNew))
    using (var zip = new ZipArchive(file, ZipArchiveMode.Create)) {
      using (var exe = zip.CreateEntry("game/example.exe").Open()) { exe.WriteByte(1); }
      using (var data = zip.CreateEntry("game/data.bin", CompressionLevel.Fastest).Open()) {
        var buffer = new byte[1024 * 1024];
        while (length > 0) {
          int count = (int)Math.Min(length, buffer.Length);
          data.Write(buffer, 0, count);
          length -= count;
        }
      }
    }
  }
}
'@ -ReferencedAssemblies System.IO.Compression
  $largeArchive = Join-Path $root 'zip64.zip'
  $largeDest = Join-Path $root 'zip64-output'
  [long]$largeLength = 4GB + 1MB
  New-Item -ItemType Directory -Path $largeDest | Out-Null
  [HydraZip64Fixture]::Create($largeArchive,$largeLength)
  $env:HYDRA_ZIP_SOURCE = $largeArchive
  $env:HYDRA_ZIP_DEST = $largeDest
  $encoded | & $powershell -NoProfile -NonInteractive -Command $decodeCommand
  if ($LASTEXITCODE -ne 0) { throw 'ZIP64 extraction failed' }
  if ((Get-Item -LiteralPath (Join-Path $largeDest 'game/data.bin')).Length -ne $largeLength) { throw 'ZIP64 output length mismatch' }
  Remove-Item -LiteralPath $largeDest -Recurse -Force
  Write-Output 'Real ZIP64 entry larger than 4 GiB extracted successfully.'
  $sentinelArchive = Join-Path $root 'sentinel.zip'
  $badCrcArchive = Join-Path $root 'sentinel-bad-crc.zip'
  [HydraZip64Fixture]::MakeSentinelFixture($largeArchive,$sentinelArchive,$false)
  [HydraZip64Fixture]::MakeSentinelFixture($largeArchive,$badCrcArchive,$true)
  $inspect = [IO.Compression.ZipFile]::OpenRead($sentinelArchive)
  try {
    if ($inspect.GetEntry('game/data.bin').Length -ne 4294967295L) { throw 'Sentinel fixture did not reproduce the unresolved length' }
  } finally { $inspect.Dispose() }
  New-Item -ItemType Directory -Path $largeDest | Out-Null
  $env:HYDRA_ZIP_SOURCE = $sentinelArchive
  $encoded | & $powershell -NoProfile -NonInteractive -Command $decodeCommand
  if ($LASTEXITCODE -ne 0) { throw 'Sentinel recovery failed' }
  if ((Get-Item -LiteralPath (Join-Path $largeDest 'game/data.bin')).Length -ne $largeLength) { throw 'Sentinel recovery output length mismatch' }
  Remove-Item -LiteralPath $largeDest -Recurse -Force
  New-Item -ItemType Directory -Path $largeDest | Out-Null
  $env:HYDRA_ZIP_SOURCE = $badCrcArchive
  $encoded | & $powershell -NoProfile -NonInteractive -Command $decodeCommand
  if ($LASTEXITCODE -ne 39) { throw 'Sentinel recovery accepted invalid CRC or failed unexpectedly' }
  if (@(Get-ChildItem -LiteralPath $largeDest -Force).Count -ne 0) { throw 'Sentinel CRC failure wrote extracted files' }
  $env:HYDRA_ZIP_SOURCE = $sentinelArchive
  $env:HYDRA_ZIP_MAX_EXPANDED = [string](3GB)
  $encoded | & $powershell -NoProfile -NonInteractive -Command $decodeCommand
  if ($LASTEXITCODE -ne 25) { throw 'Sentinel recovery ignored expansion cap' }
  if (@(Get-ChildItem -LiteralPath $largeDest -Force).Count -ne 0) { throw 'Sentinel cap failure wrote extracted files' }
  $env:HYDRA_ZIP_MAX_EXPANDED = [string](100GB)
  # Exercise the actual bundled 7-Zip decoder using a valid ZIP64 archive.
  # Simulate the old Windows reader reporting a sentinel and failed recovery,
  # without weakening or altering the archive's real compressed stream or CRC.
  $env:HYDRA_ZIP_7Z = (Resolve-Path 'binaries/7z.exe').Path
  if (!(Test-Path 'binaries/7z.dll')) { throw 'Bundled 7-Zip DLL missing' }
  $fallback = $extractor.Replace('[long]$entryLength = $entry.Length', '[long]$entryLength = $entry.Length; if ($name -eq "game/data.bin") { $entryLength = 4294967295L }')
  $fallback = $fallback.Replace('[long]$recovered = [HydraZip64Recovery]::Measure($entry,($limit - $declared))', '[long]$recovered = -1')
  if ($fallback -eq $extractor -or !$fallback.Contains('[long]$recovered = -1')) { throw 'Fallback fixture anchors missing' }
  $fallbackEncoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($fallback))
  $env:HYDRA_ZIP_SOURCE = $largeArchive
  $fallbackEncoded | & $powershell -NoProfile -NonInteractive -Command $decodeCommand
  if ($LASTEXITCODE -ne 0) { throw "Bundled 7-Zip streaming fallback failed (exit $LASTEXITCODE)" }
  if ((Get-Item -LiteralPath (Join-Path $largeDest 'game/data.bin')).Length -ne $largeLength) { throw '7-Zip fallback output length mismatch' }
  Remove-Item -LiteralPath $largeDest -Recurse -Force
  New-Item -ItemType Directory -Path $largeDest | Out-Null
  $env:HYDRA_ZIP_MAX_EXPANDED = [string](4GB)
  $fallbackEncoded | & $powershell -NoProfile -NonInteractive -Command $decodeCommand
  if ($LASTEXITCODE -ne 25) { throw '7-Zip fallback ignored expansion cap' }
  if (@(Get-ChildItem -LiteralPath $largeDest -Force).Count -ne 0) { throw '7-Zip cap failure wrote extracted files' }
  $env:HYDRA_ZIP_MAX_EXPANDED = [string](100GB)
  Write-Output 'Bundled 7-Zip streamed valid ZIP64 entry and respected the expansion cap.'
  Remove-Item -LiteralPath $largeDest,$largeArchive,$sentinelArchive,$badCrcArchive -Recurse -Force
  Write-Output 'Unresolved ZIP64 sentinel recovered with valid CRC; invalid CRC and excess expansion rejected.'
  if (Test-Path (Join-Path $root 'escaped.txt')) { throw 'Archive escaped destination' }
  Write-Output 'ZIP extraction regression tests passed.'
} finally {
  Remove-Item Env:HYDRA_ZIP_SOURCE,Env:HYDRA_ZIP_DEST,Env:HYDRA_ZIP_MAX_ARCHIVE,Env:HYDRA_ZIP_MAX_EXPANDED,Env:HYDRA_ZIP_7Z -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $root -Recurse -Force
}
# Expected rejection cases leave the child process exit code at 1.
# Return success only after every assertion and cleanup completed.
exit 0
