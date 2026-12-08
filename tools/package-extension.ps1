# Crea lo zip dell'estensione DuoFind da caricare in Chrome/Edge
# ("Carica estensione non pacchettizzata").
# Contiene solo manifest.json, app/, extension/ e cronobridge/ (niente test
# o strumenti), più le istruzioni LEGGIMI.txt. I percorsi nello zip usano "/".
#
#   powershell -ExecutionPolicy Bypass -File tools\package-extension.ps1
#   -> dist\DuoFind-estensione-<versione>.zip
param([string]$OutDir)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = Split-Path -Parent $PSScriptRoot
if (-not $OutDir) { $OutDir = Join-Path $root 'dist' }
$manifestPath = Join-Path $root 'manifest.json'
$manifest = Get-Content -Raw -Encoding UTF8 $manifestPath | ConvertFrom-Json
$version = $manifest.version

# 1. File da includere.
$files = @($manifestPath, (Join-Path $root 'update.json'), (Join-Path $root 'LICENSE'), (Join-Path $root 'THIRD_PARTY_NOTICES.md'))
foreach ($dir in 'app', 'extension', 'cronobridge') {
  $files += Get-ChildItem -Recurse -File (Join-Path $root $dir) |
    Where-Object { $_.Name -notmatch '^(\.|Thumbs\.db$|desktop\.ini$)' -and $_.Extension -notin '.map', '.log' } |
    ForEach-Object { $_.FullName }
}
$rel = { param($p) $p.Substring($root.Length + 1).Replace('\', '/') }
$names = @{}
foreach ($f in $files) { $names[(& $rel $f)] = $true }

# 2. Controlli: ogni file citato dal manifest e ogni import dei moduli esiste.
$missing = @()
$referenced = @($manifest.background.service_worker, $manifest.action.default_popup)
$referenced += $manifest.icons.PSObject.Properties | ForEach-Object { $_.Value }
$referenced += $manifest.action.default_icon.PSObject.Properties | ForEach-Object { $_.Value }
foreach ($cs in $manifest.content_scripts) { $referenced += $cs.js; if ($cs.css) { $referenced += $cs.css } }
if ($manifest.side_panel) { $referenced += $manifest.side_panel.default_path }
$referenced += 'app/worker.html' # documento del lavoro in background (aperto dal service worker)
foreach ($r in $referenced) { if (-not $names.ContainsKey($r)) { $missing += "manifest: $r" } }
foreach ($f in $files | Where-Object { $_ -like '*.js' -or $_ -like '*.html' }) {
  $text = Get-Content -Raw -Encoding UTF8 $f
  $base = Split-Path -Parent $f
  $refs = [regex]::Matches($text, '(?:import\s[^''"]*?from\s*|import\s*\(\s*|<script[^>]+src=|<link[^>]+href=)["''](\.{1,2}/[^"'']+|/[^/"''][^"'']*)["'']')
  foreach ($m in $refs) {
    $ref = $m.Groups[1].Value -replace '[?#].*$', ''
    $target = if ($ref.StartsWith('/')) { Join-Path $root $ref.TrimStart('/') } else { Join-Path $base $ref }
    $full = [System.IO.Path]::GetFullPath($target)
    if (-not $full.StartsWith($root + '\')) { continue }
    $r = & $rel $full
    if (-not $names.ContainsKey($r)) { $missing += ("{0}: {1}" -f (& $rel $f), $ref) }
  }
}
if ($missing.Count) { throw ("File mancanti nello zip:`n  " + ($missing -join "`n  ")) }

# 3. Zip.
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$zipPath = Join-Path $OutDir "DuoFind-estensione-$version.zip"
if (Test-Path $zipPath) { Remove-Item -Force $zipPath }
$fs = [System.IO.File]::Open($zipPath, [System.IO.FileMode]::CreateNew)
$zip = New-Object System.IO.Compression.ZipArchive($fs, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($f in $files) {
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f, (& $rel $f), [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
  $readme = Join-Path $PSScriptRoot 'LEGGIMI-estensione.txt'
  if (Test-Path $readme) {
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $readme, 'LEGGIMI.txt', [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
  # Aggiornamento nella stessa cartella (dati conservati): doppio clic su "Aggiorna DuoFind.cmd".
  # Aggiornamento con un tasto: "Attiva aggiornamenti con un tasto.cmd" registra updater/host.ps1.
  foreach ($pair in @(@('aggiorna-estensione.ps1', 'aggiorna.ps1'), @('Aggiorna DuoFind.cmd', 'Aggiorna DuoFind.cmd'),
      @('attiva-aggiornamenti.ps1', 'attiva-aggiornamenti.ps1'), @('Attiva aggiornamenti con un tasto.cmd', 'Attiva aggiornamenti con un tasto.cmd'),
      @('updater\host.ps1', 'updater/host.ps1'), @('updater\host.cmd', 'updater/host.cmd'))) {
    $p = Join-Path $PSScriptRoot $pair[0]
    if (-not (Test-Path $p)) { throw "Manca tools\$($pair[0])" }
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $p, $pair[1], [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
} finally { $zip.Dispose(); $fs.Dispose() }

$size = (Get-Item $zipPath).Length
Write-Host ("DuoFind {0}: {1} file, {2:N0} KB -> {3}" -f $version, ($files.Count + 7), ($size / 1KB), $zipPath)
