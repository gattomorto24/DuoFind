# Scrive app/js/data/release-notes.js (la pagina «Note di rilascio» di DuoFind)
# con le sezioni di CHANGELOG.md dalla 2.0.0 in poi e il giorno e l'ora di
# pubblicazione di ogni release, letti da GitHub con gh.
#
#   powershell -ExecutionPolicy Bypass -File tools\build-release-notes.ps1
#
# Va fatto prima del commit di ogni versione nuova (publish-release.ps1
# controlla che la versione ci sia). La versione non ancora pubblicata resta
# senza data: la pagina la prende da GitHub quando c'è.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$repo = (Get-Content -Raw -Encoding UTF8 (Join-Path $root 'update.json') | ConvertFrom-Json).repo
$log = Get-Content -Raw -Encoding UTF8 (Join-Path $root 'CHANGELOG.md')

# Giorno e ora delle release già pubblicate. Senza gh si tengono quelle di prima.
$dates = @{}
$out = Join-Path $root 'app\js\data\release-notes.js'
if (Test-Path $out) {
  foreach ($m in [regex]::Matches((Get-Content -Raw -Encoding UTF8 $out), '"version":\s*"([\d.]+)",\s*"publishedAt":\s*"([^"]+)"')) { $dates[$m.Groups[1].Value] = $m.Groups[2].Value }
}
$gh = Get-Command gh -ErrorAction SilentlyContinue
if (-not $gh -and (Test-Path 'C:\Program Files\GitHub CLI\gh.exe')) { $gh = 'C:\Program Files\GitHub CLI\gh.exe' }
if ($gh) {
  $list = & $gh release list --repo $repo --limit 200 --json tagName,publishedAt | ConvertFrom-Json
  foreach ($r in $list) { if ($r.publishedAt) { $dates[$r.tagName -replace '^v', ''] = ([datetime]$r.publishedAt).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') } }
} else { Write-Host 'gh non trovato: tengo le date che c''erano.' -ForegroundColor Yellow }

$entries = foreach ($m in [regex]::Matches($log, '(?ms)^## (\d+\.\d+\.\d+)[ \t]*\r?\n(.+?)(?=^## |\z)')) {
  $v = $m.Groups[1].Value
  if ([version]$v -lt [version]'2.0.0') { continue }
  [ordered]@{ version = $v; publishedAt = $(if ($dates[$v]) { $dates[$v] } else { $null }); notes = ($m.Groups[2].Value.Trim() -replace "`r`n", "`n") }
}
$entries = @($entries | Sort-Object { [version]$_.version } -Descending)
$json = ConvertTo-Json -InputObject $entries -Depth 4
# ConvertTo-Json di PowerShell 5 scrive < > & ' come \u003c…: tornano leggibili.
$json = [regex]::Replace($json, '\\u([0-9a-fA-F]{4})', { param($x) [string][char][Convert]::ToInt32($x.Groups[1].Value, 16) })
$js = @"
// Generato da tools/build-release-notes.ps1 con CHANGELOG.md e le date delle
// release di GitHub (in UTC). Non modificarlo a mano.
export const RELEASE_NOTES = $json;
"@
New-Item -ItemType Directory -Force (Split-Path $out) | Out-Null
[IO.File]::WriteAllText($out, ($js -replace "`r`n", "`n") + "`n", (New-Object Text.UTF8Encoding($false)))
Write-Host "Note di rilascio: $($entries.Count) versioni -> $out"
$entries | ForEach-Object { Write-Host ("  {0,-7} {1}" -f $_.version, $(if ($_.publishedAt) { $_.publishedAt } else { '(non ancora pubblicata)' })) }
