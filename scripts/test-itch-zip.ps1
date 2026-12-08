$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$source = Get-Content src/main/services/itch-butler/zip-install.ts -Raw
$match = [regex]::Match($source, '(?s)const EXTRACT = String\.raw\x60(.*?)\x60;')
if (!$match.Success) { throw 'ZIP extractor script missing' }
$extractor = $match.Groups[1].Value
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($extractor))
# Simulate a full drive without allocating huge files or altering the real production script.
$lowSpace = $extractor.Replace('if ($available -lt $needed)', 'if ($true)')
if ($lowSpace -eq $extractor) { throw 'Disk check fixture anchor missing' }
$lowSpaceEncoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($lowSpace))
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
    & $powershell -NoProfile -NonInteractive -EncodedCommand $command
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
  Test-Archive 'archive-limit' @('game/example.exe') $false $encoded 25
  $env:HYDRA_ZIP_MAX_ARCHIVE = [string](50GB)
  if (Test-Path (Join-Path $root 'escaped.txt')) { throw 'Archive escaped destination' }
  Write-Output 'ZIP extraction regression tests passed.'
} finally {
  Remove-Item Env:HYDRA_ZIP_SOURCE,Env:HYDRA_ZIP_DEST,Env:HYDRA_ZIP_MAX_ARCHIVE,Env:HYDRA_ZIP_MAX_EXPANDED -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $root -Recurse -Force
}
# Expected rejection cases leave the child process exit code at 1.
# Return success only after every assertion and cleanup completed.
exit 0
