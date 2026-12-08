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

# 3. Elenco dei file con dimensione e SHA-256 (duofind-files.json): serve al
#    trasloco in un'altra cartella, che copia DuoFind leggendo i propri file
#    (app/js/services/move-folder.js). I documenti sono facoltativi.
$readme = Join-Path $PSScriptRoot 'LEGGIMI-estensione.txt'
$optional = @('LICENSE', 'THIRD_PARTY_NOTICES.md', 'LEGGIMI.txt')
$listed = @($files | ForEach-Object { @{ full = $_; path = (& $rel $_) } })
if (Test-Path $readme) { $listed += @{ full = $readme; path = 'LEGGIMI.txt' } }
$entries = foreach ($x in $listed) {
  $e = [ordered]@{ path = $x.path; size = (Get-Item -LiteralPath $x.full).Length; sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $x.full).Hash.ToLowerInvariant() }
  if ($optional -contains $x.path) { $e.optional = $true }
  $e
}
$listJson = [ordered]@{ app = 'DuoFind'; version = $version; files = @($entries) } | ConvertTo-Json -Depth 4 -Compress

# 4. Zip.
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$zipPath = Join-Path $OutDir "DuoFind-estensione-$version.zip"
if (Test-Path $zipPath) { Remove-Item -Force $zipPath }
$fs = [System.IO.File]::Open($zipPath, [System.IO.FileMode]::CreateNew)
$zip = New-Object System.IO.Compression.ZipArchive($fs, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($f in $files) {
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f, (& $rel $f), [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
  if (Test-Path $readme) {
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $readme, 'LEGGIMI.txt', [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
  $bytes = (New-Object System.Text.UTF8Encoding($false)).GetBytes($listJson)
  $stream = $zip.CreateEntry('duofind-files.json', [System.IO.Compression.CompressionLevel]::Optimal).Open()
  try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
  # Niente programmi o script: DuoFind si aggiorna dal browser (app/js/services/self-update.js).
} finally { $zip.Dispose(); $fs.Dispose() }

$size = (Get-Item $zipPath).Length
Write-Host ("DuoFind {0}: {1} file, {2:N0} KB -> {3}" -f $version, ($files.Count + 2), ($size / 1KB), $zipPath)
