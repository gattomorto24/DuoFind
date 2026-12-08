# Aggiornamento di DuoFind con un tasto: "host nativo" del browser.
#
# Il browser avvia questo script quando DuoFind lo chiede (solo l'estensione
# DuoFind può farlo: il suo ID è l'unico in "allowed_origins"). Lo scambio è
# il protocollo standard dei messaggi nativi: 4 byte di lunghezza + JSON.
#
# Richieste accettate (nient'altro):
#   {"action":"ping"}                    -> versione su disco e cartella
#   {"action":"update","repo":"o/nome"}  -> esegue aggiorna.ps1 nella cartella
#                                           di DuoFind e restituisce l'esito
# Nessun comando arbitrario, nessun dato inviato: si scarica solo la release
# pubblica di GitHub, controllata da aggiorna.ps1.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$HostVersion = 1

$stdin = [Console]::OpenStandardInput()
$stdout = [Console]::OpenStandardOutput()

function Read-Exactly([int]$count) {
  $buf = New-Object byte[] $count
  $n = 0
  while ($n -lt $count) {
    $r = $stdin.Read($buf, $n, $count - $n)
    if ($r -le 0) { return $null }
    $n += $r
  }
  return , $buf
}

function Read-Message {
  $len = Read-Exactly 4
  if ($null -eq $len) { return $null }
  $size = [BitConverter]::ToInt32($len, 0)
  if ($size -le 0 -or $size -gt 65536) { return $null }
  $body = Read-Exactly $size
  if ($null -eq $body) { return $null }
  return [Text.Encoding]::UTF8.GetString($body) | ConvertFrom-Json
}

function Send-Message($obj) {
  $bytes = [Text.Encoding]::UTF8.GetBytes(($obj | ConvertTo-Json -Compress -Depth 6))
  $stdout.Write([BitConverter]::GetBytes([int]$bytes.Length), 0, 4)
  $stdout.Write($bytes, 0, $bytes.Length)
  $stdout.Flush()
}

function Read-Config {
  $p = Join-Path $PSScriptRoot 'config.json'
  if (-not (Test-Path $p)) { throw 'Configurazione mancante: avvia di nuovo "Attiva aggiornamenti con un tasto.cmd"' }
  $c = Get-Content -Raw -Encoding UTF8 $p | ConvertFrom-Json
  if (-not $c.extensionDir -or -not (Test-Path (Join-Path $c.extensionDir 'manifest.json'))) { throw "Cartella di DuoFind non trovata: $($c.extensionDir). Avvia di nuovo ""Attiva aggiornamenti con un tasto.cmd"" dalla cartella di DuoFind." }
  return $c
}

function Disk-Version($dir) {
  try { return (Get-Content -Raw -Encoding UTF8 (Join-Path $dir 'manifest.json') | ConvertFrom-Json).version } catch { return '' }
}

# Esegue aggiorna.ps1 in un processo separato (senza ereditare il canale dei
# messaggi) e ne legge la riga finale "DUOFIND-RESULT:{...}".
function Invoke-Update($dir, $repo) {
  $script = Join-Path $dir 'aggiorna.ps1'
  if (-not (Test-Path $script)) { throw 'aggiorna.ps1 non trovato nella cartella di DuoFind' }
  $psi = New-Object Diagnostics.ProcessStartInfo
  $psi.FileName = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $psi.Arguments = ('-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{0}" -Json -Repo "{1}"' -f $script, $repo)
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = [Text.Encoding]::UTF8
  $p = [Diagnostics.Process]::Start($psi)
  $p.StandardInput.Close()
  $errTask = $p.StandardError.ReadToEndAsync()
  $out = $p.StandardOutput.ReadToEnd()
  if (-not $p.WaitForExit(600000)) { try { $p.Kill() } catch { }; throw 'Aggiornamento interrotto: più di 10 minuti' }
  $line = ($out -split "`r?`n") | Where-Object { $_.StartsWith('DUOFIND-RESULT:') } | Select-Object -Last 1
  if (-not $line) {
    $err = ($errTask.Result + "`n" + $out).Trim()
    if ($err.Length -gt 600) { $err = $err.Substring(0, 600) }
    throw "aggiorna.ps1 non ha dato un esito. $err"
  }
  return $line.Substring('DUOFIND-RESULT:'.Length) | ConvertFrom-Json
}

try {
  $msg = Read-Message
  if ($null -eq $msg) { exit 0 }
  $cfg = Read-Config
  switch ("$($msg.action)") {
    'ping' {
      Send-Message @{ ok = $true; hostVersion = $HostVersion; dir = $cfg.extensionDir; diskVersion = (Disk-Version $cfg.extensionDir) }
    }
    'update' {
      $repo = "$($msg.repo)"
      if ($repo -notmatch '^[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}$') { throw 'Repository GitHub non valido' }
      $r = Invoke-Update $cfg.extensionDir $repo
      Send-Message @{ ok = [bool]$r.ok; updated = [bool]$r.updated; from = "$($r.from)"; to = "$($r.to)"; message = "$($r.message)"; backup = "$($r.backup)"; hostVersion = $HostVersion; diskVersion = (Disk-Version $cfg.extensionDir) }
    }
    default { throw 'Richiesta non riconosciuta' }
  }
} catch {
  try { Send-Message @{ ok = $false; message = $_.Exception.Message; hostVersion = $HostVersion } } catch { }
}
