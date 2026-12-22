# Документовед — общие функции запуска.
$ErrorActionPreference = 'Stop'
$script:Port = 8740
$script:Model = 'gemma3:4b'
$script:Root = Split-Path -Parent $PSScriptRoot
$script:OllamaExe = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'

function Say($text, $color = 'Gray') { Write-Host $text -ForegroundColor $color }
function Test-Url($url) {
  try { $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3; return $r.StatusCode -eq 200 } catch { return $false }
}
function Test-Ollama { Test-Url 'http://127.0.0.1:11434/api/tags' }
function Test-App { Test-Url "http://localhost:$($script:Port)/api/state" }
function Find-Ollama {
  if (Test-Path -LiteralPath $script:OllamaExe) { return $script:OllamaExe }
  $c = Get-Command ollama -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  return $null
}
function Start-OllamaIfNeeded {
  if (Test-Ollama) { return $true }
  $exe = Find-Ollama
  if (-not $exe) { return $false }
  Start-Process -FilePath $exe -ArgumentList 'serve' -WindowStyle Hidden
  for ($i = 0; $i -lt 40; $i++) { if (Test-Ollama) { return $true }; Start-Sleep -Seconds 1 }
  return $false
}
# Только процесс этой программы: node.exe, запущенный с server.mjs из этой папки.
function Get-AppProcess {
  $mjs = Join-Path $script:Root 'server\server.mjs'
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($mjs) }
}
function Stop-App {
  $list = @(Get-AppProcess)
  foreach ($x in $list) { Stop-Process -Id $x.ProcessId -Force }
  if ($list.Count) { Start-Sleep -Seconds 1 }
  return $list.Count
}
function Start-App([switch]$Lan) {
  if (Test-App) { return $true }
  $node = Join-Path $script:Root 'runtime\node.exe'
  if (-not (Test-Path -LiteralPath $node)) { $c = Get-Command node -ErrorAction SilentlyContinue; if (-not $c) { throw 'Не найден runtime\node.exe. Скопируйте папку программы целиком.' }; $node = $c.Source }
  $data = Join-Path $script:Root 'data'
  New-Item -ItemType Directory -Force $data | Out-Null
  $a = @('--disable-warning=ExperimentalWarning', "`"$(Join-Path $script:Root 'server\server.mjs')`"", '--port', $script:Port)
  if ($Lan) { $a += '--lan' }
  Start-Process -FilePath $node -ArgumentList $a -WindowStyle Hidden -WorkingDirectory $script:Root -RedirectStandardOutput (Join-Path $data 'server.log') -RedirectStandardError (Join-Path $data 'errors.log')
  for ($i = 0; $i -lt 20; $i++) { Start-Sleep -Milliseconds 700; if (Test-App) { return $true } }
  return $false
}