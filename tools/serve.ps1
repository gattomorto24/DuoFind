<#
  DuoFind - server locale (solo lettura) per usare l'app nel browser.

  Uso:   powershell -ExecutionPolicy Bypass -File tools\serve.ps1 [-Port 8765] [-NoBrowser]
  Apre:  http://localhost:8765/app/

  - Ascolta SOLO su questo computer (localhost / 127.0.0.1): nessun accesso dalla rete.
  - Non richiede privilegi di amministratore né installazioni (usa .NET HttpListener, incluso in Windows).
  - Serve i file della cartella DuoFind in sola lettura. Chiudi la finestra (o Ctrl+C) per fermarlo.
#>
param(
  [int]$Port = 8765,
  [switch]$NoBrowser,
  [string]$Open = 'app/',
  [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path.TrimEnd('\')

$mime = @{
  '.html' = 'text/html; charset=utf-8'; '.htm' = 'text/html; charset=utf-8'
  '.js' = 'text/javascript; charset=utf-8'; '.mjs' = 'text/javascript; charset=utf-8'
  '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json; charset=utf-8'; '.webmanifest' = 'application/manifest+json'
  '.svg' = 'image/svg+xml'; '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg'; '.webp' = 'image/webp'; '.gif' = 'image/gif'; '.ico' = 'image/x-icon'
  '.csv' = 'text/csv; charset=utf-8'; '.tsv' = 'text/tab-separated-values; charset=utf-8'; '.txt' = 'text/plain; charset=utf-8'; '.md' = 'text/plain; charset=utf-8'
  '.zip' = 'application/zip'; '.pdf' = 'application/pdf'
}

# Primo numero di porta libero a partire da $Port.
$listener = $null
for ($p = $Port; $p -lt $Port + 20; $p++) {
  $l = New-Object System.Net.HttpListener
  $l.Prefixes.Add("http://localhost:$p/")
  $l.Prefixes.Add("http://127.0.0.1:$p/")
  try { $l.Start(); $listener = $l; $Port = $p; break } catch { $l.Close() }
}
if (-not $listener) { Write-Host "Nessuna porta libera tra $Port e $($Port + 19)." -ForegroundColor Red; exit 1 }

$url = "http://localhost:$Port/$Open"
Write-Host ''
Write-Host '  DuoFind e'' in esecuzione.' -ForegroundColor Green
Write-Host "  Apri nel browser:  $url"
Write-Host '  Per fermarlo chiudi questa finestra o premi Ctrl+C.'
Write-Host ''
if (-not $NoBrowser) { Start-Process $url }

function Send-Text($res, [int]$code, [string]$text) {
  $res.StatusCode = $code
  $bytes = [Text.Encoding]::UTF8.GetBytes($text)
  $res.ContentType = 'text/plain; charset=utf-8'
  $res.ContentLength64 = $bytes.Length
  $res.OutputStream.Write($bytes, 0, $bytes.Length)
}

try {
  while ($listener.IsListening) {
    $task = $listener.GetContextAsync()
    while (-not $task.AsyncWaitHandle.WaitOne(250)) { }
    $ctx = $task.GetAwaiter().GetResult()
    $req = $ctx.Request; $res = $ctx.Response
    $code = 200
    try {
      $res.Headers.Add('Cache-Control', 'no-cache')
      $res.Headers.Add('X-Content-Type-Options', 'nosniff')
      $res.Headers.Add('Referrer-Policy', 'no-referrer')
      if ($req.HttpMethod -ne 'GET' -and $req.HttpMethod -ne 'HEAD') { $code = 405; Send-Text $res 405 'Metodo non consentito' }
      else {
        $path = [Uri]::UnescapeDataString($req.Url.AbsolutePath)
        if ($path -eq '/') { $code = 302; $res.Redirect("/$Open") }
        else {
          $rel = $path.TrimStart('/').Replace('/', '\')
          $full = [IO.Path]::GetFullPath((Join-Path $root $rel))
          if (-not ($full -eq $root -or $full.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase))) { $code = 403; Send-Text $res 403 'Accesso negato' }
          elseif (Test-Path -LiteralPath $full -PathType Container) {
            if (-not $path.EndsWith('/')) { $code = 301; $res.Redirect("$path/") }
            else { $full = Join-Path $full 'index.html' }
          }
          if ($code -eq 200) {
            if (-not (Test-Path -LiteralPath $full -PathType Leaf)) { $code = 404; Send-Text $res 404 "Non trovato: $path" }
            else {
              $ext = [IO.Path]::GetExtension($full).ToLowerInvariant()
              $res.ContentType = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
              $fs = [IO.File]::OpenRead($full)
              try {
                $res.ContentLength64 = $fs.Length
                if ($req.HttpMethod -eq 'GET') { $fs.CopyTo($res.OutputStream) }
              } finally { $fs.Dispose() }
            }
          }
        }
      }
    } catch {
      $code = 500
      try { Send-Text $res 500 "Errore: $($_.Exception.Message)" } catch { }
    } finally {
      try { $res.Close() } catch { }
    }
    if (-not $Quiet) { Write-Host ("{0} {1} {2}" -f $code, $req.HttpMethod, $req.Url.AbsolutePath) -ForegroundColor DarkGray }
  }
} finally {
  $listener.Stop(); $listener.Close()
}
