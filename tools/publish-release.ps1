# Pubblica una nuova versione di DuoFind come release di GitHub.
#
#   powershell -ExecutionPolicy Bypass -File tools\publish-release.ps1
#
# Prima: alza "version" in manifest.json e scrivi la sezione "## <versione>"
# in CHANGELOG.md, poi fai il commit. Lo script:
#   1. controlla che tutto sia pronto (commit fatto, versione nuova, novità scritte);
#   2. esegue i test automatici;
#   3. crea dist\DuoFind-estensione-<versione>.zip;
#   4. crea il tag v<versione>, lo invia a GitHub e pubblica la release con lo zip.
# Da quel momento DuoFind, sui computer dove è installato, vede la versione
# nuova e la installa con «Installa aggiornamento».
# Serve GitHub CLI (gh) già collegato all'account: gh auth login
param([switch]$DryRun)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
function Fail($m) { Write-Host "ERRORE: $m" -ForegroundColor Red; exit 1 }
function Step($m) { Write-Host "`n== $m" -ForegroundColor Cyan }

$version = (Get-Content -Raw -Encoding UTF8 (Join-Path $root 'manifest.json') | ConvertFrom-Json).version
$tag = "v$version"
$repo = (Get-Content -Raw -Encoding UTF8 (Join-Path $root 'update.json') | ConvertFrom-Json).repo
if (-not $repo) { Fail 'update.json non indica il repository GitHub.' }

Step "DuoFind $version -> $repo"
foreach ($c in 'git', 'gh') { if (-not (Get-Command $c -ErrorAction SilentlyContinue)) { Fail "$c non trovato." } }
if (git status --porcelain) { Fail 'Ci sono modifiche senza commit: fai prima il commit.' }
if (git tag --list $tag) { Fail "Il tag $tag esiste già: alza la versione in manifest.json." }
$log = Get-Content -Raw -Encoding UTF8 (Join-Path $root 'CHANGELOG.md')
$m = [regex]::Match($log, ('(?ms)^## ' + [regex]::Escape($version) + '[ \t]*\r?\n(.+?)(?=^## |\z)'))
if (-not $m.Success -or -not $m.Groups[1].Value.Trim()) { Fail "Manca la sezione '## $version' in CHANGELOG.md." }
$notes = $m.Groups[1].Value.Trim()
# La pagina «Note di rilascio» di DuoFind deve avere anche questa versione.
$relNotes = Join-Path $root 'app\js\data\release-notes.js'
if (-not (Test-Path $relNotes) -or -not (Select-String -Path $relNotes -SimpleMatch "`"version`":  `"$version`"" -Quiet)) {
  Fail "La versione $version manca nelle note di rilascio: esegui tools\build-release-notes.ps1 e fai il commit."
}

Step 'Test automatici'
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'run-tests.ps1')
if ($LASTEXITCODE -ne 0) { Fail 'I test non sono passati.' }

Step 'Pacchetto'
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'package-extension.ps1')
if ($LASTEXITCODE -ne 0) { Fail 'Pacchetto non creato.' }
$zip = Join-Path $root "dist\DuoFind-estensione-$version.zip"
if (-not (Test-Path $zip)) { Fail "Non trovo $zip" }

if ($DryRun) { Write-Host "`nProva: niente tag, niente release. Novità:`n$notes"; exit 0 }

Step "Tag $tag e release"
git tag -a $tag -m "DuoFind $version"
git push origin HEAD
git push origin $tag
$notesFile = Join-Path ([IO.Path]::GetTempPath()) "duofind-notes-$version.md"
[IO.File]::WriteAllText($notesFile, $notes, (New-Object Text.UTF8Encoding($false)))
try {
  gh release create $tag $zip --repo $repo --title "DuoFind $version" --notes-file $notesFile --verify-tag
  if ($LASTEXITCODE -ne 0) { Fail 'Release non creata.' }
} finally { Remove-Item -Force $notesFile -ErrorAction SilentlyContinue }
Write-Host "`nPubblicata: https://github.com/$repo/releases/tag/$tag" -ForegroundColor Green
