<#
  DuoFind - esegue i test automatici in un browser senza finestra (Edge o Chrome).

  Uso:
    powershell -ExecutionPolicy Bypass -File tools\run-tests.ps1            # test delle singole parti
    powershell -ExecutionPolicy Bypass -File tools\run-tests.ps1 -Eval      # anche la valutazione sul dataset sintetico
    powershell -ExecutionPolicy Bypass -File tools\run-tests.ps1 -Browser "C:\percorso\chrome.exe"

  Come funziona:
    1. avvia (se serve) il server locale tools\serve.ps1;
    2. apre tests/index.html in Edge/Chrome "headless" con un profilo temporaneo
       (il tuo profilo, i tuoi dati e le tue estensioni non vengono usati);
    3. legge il titolo della pagina dall'elenco delle schede che il browser espone
       solo su 127.0.0.1 (--remote-debugging-port): "PASS n/m" oppure "FAIL n/m";
    4. chiude il browser, cancella il profilo temporaneo ed esce con codice 0 (tutto
       superato) o 1 (qualcosa e' fallito o non si e' concluso in tempo).
#>
param(
  [int]$Port = 8765,
  [switch]$Eval,
  [string]$Browser = '',
  [int]$TimeoutSec = 300
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path

function Find-Browser {
  $candidates = @(
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
  )
  foreach ($c in $candidates) { if ($c -and (Test-Path -LiteralPath $c)) { return $c } }
  return $null
}

function Test-Url([string]$u) {
  try { $r = Invoke-WebRequest -UseBasicParsing -Uri $u -TimeoutSec 3; return $r.StatusCode -eq 200 } catch { return $false }
}

function Get-FreePort([int]$start) {
  for ($p = $start; $p -lt $start + 50; $p++) {
    $l = New-Object System.Net.Sockets.TcpListener([Net.IPAddress]::Loopback, $p)
    try { $l.Start(); $l.Stop(); return $p } catch { }
  }
  throw "Nessuna porta libera a partire da $start"
}

if (-not $Browser) { $Browser = Find-Browser }
if (-not $Browser -or -not (Test-Path -LiteralPath $Browser)) {
  Write-Host 'Microsoft Edge o Google Chrome non trovati. Indica il percorso con -Browser "...\chrome.exe".' -ForegroundColor Red
  exit 2
}

# 1. Server locale: riusa quello gia' avviato, altrimenti ne avvia uno.
$server = $null
$base = "http://localhost:$Port"
if (-not (Test-Url "$base/tests/index.html")) {
  $Port = Get-FreePort $Port
  $base = "http://localhost:$Port"
  $server = Start-Process -PassThru -WindowStyle Hidden -FilePath 'powershell.exe' -ArgumentList @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $root 'tools\serve.ps1'), '-Port', $Port, '-NoBrowser', '-Quiet')
  $ok = $false
  for ($i = 0; $i -lt 40; $i++) { Start-Sleep -Milliseconds 250; if (Test-Url "$base/tests/index.html") { $ok = $true; break } }
  if (-not $ok) { Write-Host "Il server locale non risponde su $base" -ForegroundColor Red; if ($server) { Stop-Process -Id $server.Id -Force }; exit 2 }
}

function Invoke-Page([string]$url, [string]$label) {
  $profileDir = Join-Path ([IO.Path]::GetTempPath()) ("duofind-test-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $profileDir | Out-Null
  $debugPort = Get-FreePort 9333
  $browserArgs = @('--headless=new', "--user-data-dir=$profileDir", "--remote-debugging-port=$debugPort",
    '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows', $url)
  $proc = Start-Process -PassThru -FilePath $Browser -ArgumentList $browserArgs
  $title = ''
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  Write-Host "  $label ..." -NoNewline
  try {
    while ((Get-Date) -lt $deadline) {
      Start-Sleep -Seconds 1
      try {
        $tabs = Invoke-RestMethod -Uri "http://127.0.0.1:$debugPort/json/list" -TimeoutSec 3
        $page = $tabs | Where-Object { $_.type -eq 'page' -and $_.url -like "$base*" } | Select-Object -First 1
        if ($page -and ($page.title -match '^(PASS|FAIL) ')) { $title = $page.title; break }
      } catch { }
    }
  } finally {
    try { Stop-Process -Id $proc.Id -Force -ErrorAction Stop } catch { }
    Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" -ErrorAction SilentlyContinue |
      Where-Object { $_.CommandLine -and $_.CommandLine.Contains($profileDir) } |
      ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch { } }
    Start-Sleep -Milliseconds 500
    try { Remove-Item -Recurse -Force -LiteralPath $profileDir -ErrorAction Stop } catch { }
  }
  if (-not $title) { Write-Host ' TEMPO SCADUTO' -ForegroundColor Red; return $false }
  if ($title -like 'PASS*') { Write-Host " $title" -ForegroundColor Green; return $true }
  Write-Host " $title" -ForegroundColor Red
  Write-Host "    Dettagli: apri $url nel browser." -ForegroundColor Yellow
  return $false
}

Write-Host ''
Write-Host "DuoFind - test automatici ($([IO.Path]::GetFileNameWithoutExtension($Browser)) headless)"
$allOk = $true
try {
  if (-not (Invoke-Page "$base/tests/index.html" 'Test delle singole parti')) { $allOk = $false }
  if ($Eval) {
    if (-not (Invoke-Page "$base/tests/eval.html?run=eval" 'Valutazione sul dataset sintetico')) { $allOk = $false }
  }
} finally {
  if ($server) { try { Stop-Process -Id $server.Id -Force -ErrorAction Stop } catch { } }
}
Write-Host ''
if ($allOk) { exit 0 } else { exit 1 }
