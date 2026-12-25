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
  [string]$Suite = '',
  [string]$TestName = '',
  [string]$Report = '',
  [int]$TimeoutSec = 300,
  # In quante pagine dividere i test (solo la suite completa) e quale eseguire.
  [int]$Parts = 6,
  [int]$Part = 0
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
  $debugPort = Get-FreePort (9333 + 20 * $Part)
  $browserArgs = @('--headless=new', "--user-data-dir=$profileDir", "--remote-debugging-port=$debugPort",
    '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows', $url)
  $proc = Start-Process -PassThru -WindowStyle Hidden -FilePath $Browser -ArgumentList $browserArgs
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
    if ($title -and $page.webSocketDebuggerUrl) {
      # Solo il browser temporaneo creato da questo test, sulla porta locale.
      $socket = New-Object Net.WebSockets.ClientWebSocket
      try {
        $socket.ConnectAsync([uri]$page.webSocketDebuggerUrl, [Threading.CancellationToken]::None).GetAwaiter().GetResult() | Out-Null
        $payload = '{"id":1,"method":"Runtime.evaluate","params":{"expression":"JSON.stringify(window.__DUOFIND_TESTS__)","returnByValue":true}}'
        $bytes = [Text.Encoding]::UTF8.GetBytes($payload)
        $socket.SendAsync([ArraySegment[byte]]::new($bytes), [Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None).GetAwaiter().GetResult() | Out-Null
        $buffer = New-Object byte[] 65536
        $reply = ''
        do {
          $received = $socket.ReceiveAsync([ArraySegment[byte]]::new($buffer), [Threading.CancellationToken]::None).GetAwaiter().GetResult()
          $reply += [Text.Encoding]::UTF8.GetString($buffer, 0, $received.Count)
        } while (-not $received.EndOfMessage)
        $json = ($reply | ConvertFrom-Json).result.result.value
        if ($json) {
          $results = $json | ConvertFrom-Json
          foreach ($failure in $results.failures) { Write-Host ([Environment]::NewLine + ("    {0}: {1}" -f $failure.test, $failure.message)) -ForegroundColor Red }
          if ($Report) {
            $reportPath = [IO.Path]::GetFullPath((Join-Path $root $Report))
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $reportPath) | Out-Null
            [IO.File]::WriteAllText($reportPath, $json, (New-Object Text.UTF8Encoding($false)))
          }
        }
      } catch { Write-Host (" Risultati dettagliati non disponibili: " + $_.Exception.Message) }
      finally { $socket.Dispose() }
    }
  } finally {
    try { Stop-Process -Id $proc.Id -Force -ErrorAction Stop } catch { }
    Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" -ErrorAction SilentlyContinue |
      Where-Object { $_.CommandLine -and $_.CommandLine.Contains($profileDir) } |
      ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch { } }
    Start-Sleep -Milliseconds 500
    $resolvedProfile = [IO.Path]::GetFullPath($profileDir)
    $resolvedTemp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    if ($resolvedProfile.StartsWith($resolvedTemp, [StringComparison]::OrdinalIgnoreCase) -and
        [IO.Path]::GetFileName($resolvedProfile) -match '^duofind-test-[a-f0-9]{32}$') {
      try { Remove-Item -Recurse -Force -LiteralPath $resolvedProfile -ErrorAction Stop } catch { }
    }
  }
  if (-not $title) { Write-Host ' TEMPO SCADUTO' -ForegroundColor Red; return $false }
  if ($title -like 'PASS*' -and $title -notmatch '^PASS 0/0$') { Write-Host " $title" -ForegroundColor Green; return $true }
  Write-Host " $title" -ForegroundColor Red
  Write-Host "    Dettagli: apri $url nel browser." -ForegroundColor Yellow
  return $false
}

Write-Host ''
Write-Host "DuoFind - test automatici ($([IO.Path]::GetFileNameWithoutExtension($Browser)) headless)"
$allOk = $true
try {
  if (-not $Part -and $Parts -gt 1 -and -not $Suite -and -not $TestName -and -not $Report) {
    # Suite completa: una pagina per parte, tutte insieme, sullo stesso server.
    $children = 1..$Parts | ForEach-Object {
      $log = Join-Path ([IO.Path]::GetTempPath()) ("duofind-parte-" + [Guid]::NewGuid().ToString('N') + '.txt')
      $child = Start-Process -PassThru -WindowStyle Hidden -FilePath 'powershell.exe' -RedirectStandardOutput $log -ArgumentList @(
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-Port', $Port, '-Browser', "`"$Browser`"",
        '-TimeoutSec', $TimeoutSec, '-Parts', $Parts, '-Part', $_)
      $null = $child.Handle # senza, ExitCode resta vuoto
      [pscustomobject]@{ N = $_; Process = $child; Log = $log }
    }
    foreach ($c in $children) {
      $c.Process.WaitForExit()
      Write-Host "  Parte $($c.N) di $Parts"
      Get-Content -LiteralPath $c.Log | Where-Object { $_.Trim() -and $_ -notmatch '^DuoFind - ' } | ForEach-Object { Write-Host "  $_" }
      Remove-Item -LiteralPath $c.Log -Force -ErrorAction SilentlyContinue
      if ($c.Process.ExitCode -ne 0) { $allOk = $false }
    }
  } else {
  $query = '?solo=' + [uri]::EscapeDataString($Suite) + '&test=' + [uri]::EscapeDataString($TestName)
  if ($Part) { $query += "&parte=$Part/$Parts" }
  if (-not (Invoke-Page "$base/tests/index.html$query" 'Test delle singole parti')) { $allOk = $false }
  }
  if ($Eval) {
    if (-not (Invoke-Page "$base/tests/eval.html?run=eval" 'Valutazione sul dataset sintetico')) { $allOk = $false }
  }
} finally {
  if ($server) { try { Stop-Process -Id $server.Id -Force -ErrorAction Stop } catch { } }
}
Write-Host ''
if ($allOk) { exit 0 } else { exit 1 }
