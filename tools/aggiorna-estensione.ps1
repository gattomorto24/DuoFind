# Aggiorna DuoFind nella STESSA cartella, senza perdere i dati.
#
# Nello zip dell'estensione si chiama "aggiorna.ps1". Si avvia:
#   - con il tasto "Installa aggiornamento" di DuoFind (dopo "Attiva aggiornamenti con
#     un tasto.cmd"): lo esegue l'host nativo con -Json, senza finestre;
#   - oppure a mano, con un doppio clic su "Aggiorna DuoFind.cmd".
# Cosa fa:
#   1. legge l'ultima release del repository GitHub indicato in update.json
#      (oppure usa lo zip passato con -ZipPath, senza internet);
#   2. scarica lo zip "DuoFind-estensione-<versione>.zip" allegato alla release
#      e, se GitHub ne pubblica l'impronta SHA-256, la confronta;
#   3. controlla che sia davvero DuoFind e che la versione sia più nuova;
#   4. salva una copia dei file attuali in %LOCALAPPDATA%\DuoFind\backup;
#   5. copia i file nuovi in questa cartella.
# Chrome/Edge identificano un'estensione "non pacchettizzata" dalla sua
# cartella: stessa cartella = stesso ID = stessi dati (annunci, coda Vinted,
# armadio di CronoBridge).
#
# Nessun dato dell'utente viene inviato: si scarica solo la release pubblica.
param(
  [string]$Repo,
  [string]$ZipPath,
  [switch]$Force,
  [switch]$Json
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.IO.Compression.FileSystem
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$root = $PSScriptRoot
$script:result = [ordered]@{ ok = $false; updated = $false; from = ''; to = ''; message = ''; backup = '' }
function Say($m, $color = 'Gray') { if (-not $Json) { Write-Host $m -ForegroundColor $color } }
function Finish([bool]$ok, [string]$message, [int]$code = 0) {
  $script:result.ok = $ok
  $script:result.message = $message
  if ($Json) { Write-Output ('DUOFIND-RESULT:' + ($script:result | ConvertTo-Json -Compress)) }
  else { Write-Host ''; Write-Host $message -ForegroundColor $(if ($ok) { 'Green' } else { 'Red' }) }
  exit $code
}
function Fail($msg) { Finish $false "ERRORE: $msg" 1 }
function Read-Manifest($dir) {
  $p = Join-Path $dir 'manifest.json'
  if (-not (Test-Path $p)) { return $null }
  return Get-Content -Raw -Encoding UTF8 $p | ConvertFrom-Json
}
function Compare-Version($a, $b) {
  $pa = @("$a".TrimStart('v', 'V').Split('.') | ForEach-Object { [int]$_ })
  $pb = @("$b".TrimStart('v', 'V').Split('.') | ForEach-Object { [int]$_ })
  for ($i = 0; $i -lt [Math]::Max($pa.Count, $pb.Count); $i++) {
    $x = if ($i -lt $pa.Count) { $pa[$i] } else { 0 }
    $y = if ($i -lt $pb.Count) { $pb[$i] } else { 0 }
    if ($x -ne $y) { return [Math]::Sign($x - $y) }
  }
  return 0
}

$current = Read-Manifest $root
if (-not $current -or $current.name -notmatch 'DuoFind') { Fail "Questo script va lasciato nella cartella di DuoFind (accanto a manifest.json)." }
# La cartella dei sorgenti (con tools\ e tests\) si aggiorna con git, non da qui.
if (Test-Path (Join-Path $root 'tools\package-extension.ps1')) { Fail "Questa è la cartella dei sorgenti di DuoFind: aggiornala con git. Lo script serve per la cartella estratta dallo zip." }
$script:result.from = "$($current.version)"
Say "DuoFind installato: versione $($current.version)"
Say "Cartella: $root"

$work = Join-Path ([IO.Path]::GetTempPath()) ("DuoFind-aggiorna-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $work | Out-Null
try {
  # 1-2. Lo zip della nuova versione.
  if ($ZipPath) {
    if (-not (Test-Path $ZipPath)) { Fail "File non trovato: $ZipPath" }
    $zip = (Resolve-Path $ZipPath).Path
  } else {
    $updateFile = Join-Path $root 'update.json'
    if (-not $Repo -and (Test-Path $updateFile)) { $Repo = (Get-Content -Raw -Encoding UTF8 $updateFile | ConvertFrom-Json).repo }
    if (-not $Repo -and -not $Json) {
      Write-Host ''
      $Repo = Read-Host 'Repository GitHub delle release (proprietario/nome)'
    }
    $Repo = "$Repo".Trim() -replace '^(https?://)?(www\.)?github\.com/', '' -replace '\.git$', '' -replace '/+$', ''
    if ($Repo -notmatch '^[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}$') { Fail "Repository GitHub non valido: scrivilo come proprietario/nome." }
    # Ricorda il repository per le prossime volte (e per il controllo nell'app).
    if (Test-Path $updateFile) {
      $u = Get-Content -Raw -Encoding UTF8 $updateFile | ConvertFrom-Json
      if (-not $u.repo) { [IO.File]::WriteAllText($updateFile, ("{`n  `"repo`": `"$Repo`"`n}`n"), (New-Object Text.UTF8Encoding($false))) }
    }

    Say "Controllo l'ultima release di $Repo ..."
    try {
      $rel = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -Headers @{ Accept = 'application/vnd.github+json'; 'User-Agent' = 'DuoFind-updater' }
    } catch {
      Fail "Impossibile leggere le release di $Repo ($($_.Exception.Message)). Il repository deve essere pubblico e avere almeno una release."
    }
    $asset = $null
    foreach ($a in @($rel.assets)) { if ($a.name -match '^DuoFind-estensione-[\d.]+\.zip$') { $asset = $a; break } }
    if (-not $asset) { Fail "La release $($rel.tag_name) non ha allegato un file DuoFind-estensione-<versione>.zip." }
    if ($asset.browser_download_url -notmatch '^https://github\.com/') { Fail 'Indirizzo di download inatteso.' }
    $tagVersion = "$($rel.tag_name)".TrimStart('v', 'V')
    if (-not $Force -and (Compare-Version $tagVersion $current.version) -le 0) {
      $script:result.to = "$($current.version)"
      Finish $true "Hai già l'ultima versione ($($current.version))."
    }
    Say "Scarico $($asset.name) ($([Math]::Round($asset.size / 1KB)) KB) ..."
    $zip = Join-Path $work $asset.name
    Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zip -UseBasicParsing -Headers @{ 'User-Agent' = 'DuoFind-updater' }
    if ($asset.size -and (Get-Item $zip).Length -ne [long]$asset.size) { Fail 'Download incompleto: riprova.' }
    if ("$($asset.digest)" -match '^sha256:([0-9a-f]{64})$') {
      $got = (Get-FileHash -Algorithm SHA256 $zip).Hash.ToLower()
      if ($got -ne $Matches[1]) { Fail "L'impronta SHA-256 del file scaricato non corrisponde a quella pubblicata su GitHub." }
      Say 'Impronta SHA-256 verificata.'
    }
  }

  # 3. Estrazione e controlli.
  $new = Join-Path $work 'nuova'
  [IO.Compression.ZipFile]::ExtractToDirectory($zip, $new)
  $src = $new
  if (-not (Test-Path (Join-Path $src 'manifest.json'))) {
    $sub = @(Get-ChildItem -Directory $new | Where-Object { Test-Path (Join-Path $_.FullName 'manifest.json') })
    if ($sub.Count -eq 1) { $src = $sub[0].FullName }
  }
  $next = Read-Manifest $src
  if (-not $next -or $next.name -ne $current.name) { Fail "Lo zip non contiene DuoFind." }
  foreach ($d in 'app', 'extension', 'cronobridge') { if (-not (Test-Path (Join-Path $src $d))) { Fail "Lo zip è incompleto (manca la cartella $d)." } }
  $script:result.to = "$($next.version)"
  if (-not $Force -and (Compare-Version $next.version $current.version) -le 0) {
    Finish $true "Lo zip contiene la versione $($next.version): non è più nuova di quella installata ($($current.version))."
  }

  # 4. Copia di sicurezza dei file attuali (i dati sono nel browser e non si toccano).
  $backupRoot = Join-Path $env:LOCALAPPDATA 'DuoFind\backup'
  $backup = Join-Path $backupRoot ("{0}-{1}" -f $current.version, (Get-Date -Format 'yyyyMMdd-HHmmss'))
  New-Item -ItemType Directory -Force -Path $backup | Out-Null
  foreach ($d in 'app', 'extension', 'cronobridge', 'updater') {
    if (Test-Path (Join-Path $root $d)) { Copy-Item -Recurse -Force (Join-Path $root $d) (Join-Path $backup $d) }
  }
  Get-ChildItem -File $root | Copy-Item -Destination $backup -Force
  $script:result.backup = $backup
  # Si tengono le ultime 3 copie.
  Get-ChildItem -Directory $backupRoot | Sort-Object CreationTime -Descending | Select-Object -Skip 3 | Remove-Item -Recurse -Force

  # 5. Copia dei file nuovi nella stessa cartella.
  Say "Installo la versione $($next.version) ..."
  foreach ($d in 'app', 'extension', 'cronobridge', 'updater') {
    if (-not (Test-Path (Join-Path $src $d))) { continue }
    # /MIR: la cartella diventa identica a quella nuova (i file vecchi non più usati spariscono).
    & robocopy (Join-Path $src $d) (Join-Path $root $d) /MIR /R:2 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { Fail "Copia della cartella $d non riuscita (codice $LASTEXITCODE). I file precedenti sono in $backup" }
  }
  $localUpdate = Join-Path $root 'update.json'
  $keepUpdate = $false
  if (Test-Path $localUpdate) { $keepUpdate = [bool](Get-Content -Raw -Encoding UTF8 $localUpdate | ConvertFrom-Json).repo }
  # manifest.json per ultimo: finché non cambia, DuoFind vede ancora la versione in uso.
  foreach ($f in Get-ChildItem -File $src | Sort-Object { $_.Name -eq 'manifest.json' }) {
    if ($f.Name -eq 'update.json' -and $keepUpdate) { continue }
    Copy-Item -Force $f.FullName (Join-Path $root $f.Name)
  }
  $global:LASTEXITCODE = 0

  # Programma dell'aggiornamento con un tasto: se è attivo, si aggiorna anche lui.
  $hostDir = Join-Path $env:LOCALAPPDATA 'DuoFind\updater'
  $activate = Join-Path $root 'attiva-aggiornamenti.ps1'
  if ((Test-Path (Join-Path $hostDir 'config.json')) -and (Test-Path $activate)) {
    try {
      $cfg = Get-Content -Raw -Encoding UTF8 (Join-Path $hostDir 'config.json') | ConvertFrom-Json
      & powershell -NoProfile -ExecutionPolicy Bypass -File $activate -Quiet -ExtensionId $cfg.extensionId | Out-Null
    } catch { Say "Programma di aggiornamento non rinnovato: $($_.Exception.Message)" 'Yellow' }
  }

  $script:result.updated = $true
  if (-not $Json) {
    Say "I tuoi dati restano: annunci, coda Vinted e armadio sono nel browser, non in questa cartella."
    Say "Copia dei file precedenti: $backup"
  }
  Finish $true "Fatto: DuoFind $($next.version) è nella cartella. Apri DuoFind e premi 'Riavvia' (oppure in chrome://extensions premi Ricarica)."
} finally {
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
