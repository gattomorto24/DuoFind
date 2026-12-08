# Attiva l'aggiornamento di DuoFind con un tasto (da fare una volta sola).
#
# Nello zip dell'estensione si avvia con un doppio clic su
# "Attiva aggiornamenti con un tasto.cmd". Cosa fa, solo per il tuo utente
# Windows (niente permessi di amministratore):
#   1. copia il piccolo programma di aggiornamento in %LOCALAPPDATA%\DuoFind\updater;
#   2. lo registra in Chrome e in Edge come "host nativo" com.duofind.updater,
#      utilizzabile SOLO dall'estensione DuoFind caricata da questa cartella;
#   3. da quel momento, in DuoFind il tasto "Installa aggiornamento" scarica la versione
#      nuova da GitHub, la installa in questa cartella e riavvia DuoFind.
# Per disattivare:  powershell -ExecutionPolicy Bypass -File attiva-aggiornamenti.ps1 -Remove
param(
  [string]$ExtensionId,
  [switch]$Remove,
  [switch]$Quiet
)
$ErrorActionPreference = 'Stop'
$HostName = 'com.duofind.updater'
$target = Join-Path $env:LOCALAPPDATA 'DuoFind\updater'
$keys = @("HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName", "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$HostName")
function Say($m, $color = 'Gray') { if (-not $Quiet) { Write-Host $m -ForegroundColor $color } }
function Fail($m) { Write-Host "ERRORE: $m" -ForegroundColor Red; exit 1 }

if ($Remove) {
  foreach ($k in $keys) { if (Test-Path $k) { Remove-Item -Force $k } }
  if (Test-Path $target) { Remove-Item -Recurse -Force $target }
  Say 'Aggiornamento con un tasto disattivato.' 'Green'
  exit 0
}

# ID di un'estensione "non pacchettizzata": Chrome ed Edge lo ricavano dal
# percorso della cartella (lettera di unità maiuscola, UTF-16, SHA-256, primi
# 16 byte, cifre esadecimali 0-f scritte come lettere a-p).
function Get-UnpackedExtensionId([string]$path) {
  $p = [IO.Path]::GetFullPath($path).TrimEnd('\')
  if ($p -match '^[a-z]:') { $p = $p.Substring(0, 1).ToUpper() + $p.Substring(1) }
  $sha = [Security.Cryptography.SHA256]::Create()
  $hash = $sha.ComputeHash([Text.Encoding]::Unicode.GetBytes($p))
  $hex = -join ($hash[0..15] | ForEach-Object { $_.ToString('x2') })
  return -join ($hex.ToCharArray() | ForEach-Object { [char]([Convert]::ToInt32([string]$_, 16) + 97) })
}

$root = $PSScriptRoot
$manifestPath = Join-Path $root 'manifest.json'
if (-not (Test-Path $manifestPath)) { Fail 'Questo script va lasciato nella cartella di DuoFind (accanto a manifest.json).' }
$manifest = Get-Content -Raw -Encoding UTF8 $manifestPath | ConvertFrom-Json
if ($manifest.name -notmatch 'DuoFind') { Fail 'La cartella non contiene DuoFind.' }
$source = Join-Path $root 'updater'
if (-not (Test-Path (Join-Path $source 'host.ps1'))) { $source = Join-Path $root 'tools\updater' }
if (-not (Test-Path (Join-Path $source 'host.ps1'))) { Fail 'Manca la cartella "updater" di DuoFind: estrai di nuovo lo zip completo.' }
if (-not $ExtensionId) { $ExtensionId = Get-UnpackedExtensionId $root }
if ($ExtensionId -notmatch '^[a-p]{32}$') { Fail "ID dell'estensione non valido: $ExtensionId" }

New-Item -ItemType Directory -Force -Path $target | Out-Null
$enc = New-Object Text.UTF8Encoding($true)
foreach ($f in 'host.ps1', 'host.cmd') {
  $dest = Join-Path $target $f
  $new = [IO.File]::ReadAllBytes((Join-Path $source $f))
  # host.cmd si riscrive solo se cambia (il browser potrebbe averlo in uso).
  if ((Test-Path $dest) -and ([Convert]::ToBase64String([IO.File]::ReadAllBytes($dest)) -eq [Convert]::ToBase64String($new))) { continue }
  [IO.File]::WriteAllBytes($dest, $new)
}
[IO.File]::WriteAllText((Join-Path $target 'config.json'), (@{ extensionDir = $root; extensionId = $ExtensionId; activatedAt = (Get-Date).ToString('o') } | ConvertTo-Json), $enc)
$hostManifest = [ordered]@{
  name = $HostName
  description = 'DuoFind: aggiornamento con un tasto dalle release di GitHub'
  path = (Join-Path $target 'host.cmd')
  type = 'stdio'
  allowed_origins = @("chrome-extension://$ExtensionId/")
}
$hostManifestPath = Join-Path $target "$HostName.json"
[IO.File]::WriteAllText($hostManifestPath, ($hostManifest | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
foreach ($k in $keys) {
  if (-not (Test-Path $k)) { New-Item -Force -Path $k | Out-Null }
  Set-Item -Path $k -Value $hostManifestPath
}

Say ''
Say 'Aggiornamento con un tasto attivato.' 'Green'
Say "Cartella di DuoFind: $root"
Say "ID dell'estensione:  $ExtensionId"
Say 'In DuoFind (Impostazioni > Aggiornamenti) controlla che l''ID sia lo stesso: se il browser ne mostra un altro,'
Say 'avvia di nuovo questo script con:  -ExtensionId <ID mostrato dal browser>'
Say 'Ora in DuoFind premi "Installa aggiornamento" quando c''e'' una versione nuova: fa tutto da solo.'
