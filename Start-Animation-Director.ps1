param(
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$projectRoot = $PSScriptRoot
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
$npmCommand = Get-Command npm.cmd -ErrorAction SilentlyContinue
$vitePath = Join-Path $projectRoot 'node_modules\vite\bin\vite.js'
$distPath = Join-Path $projectRoot 'dist\index.html'
$runtimePath = Join-Path $projectRoot '.runtime'

if (-not $nodeCommand -or -not $npmCommand) {
  throw 'Node.js/npm was not found. Ask your Agent to install the project dependencies.'
}
$nodePath = $nodeCommand.Source
if (-not (Test-Path -LiteralPath $vitePath)) {
  throw 'WebApp dependencies are missing. Ask your Agent to install them.'
}
if (-not (Test-Path -LiteralPath $distPath)) {
  $build = Start-Process -FilePath $npmCommand.Source -ArgumentList 'run', 'build' -WorkingDirectory $projectRoot -Wait -PassThru -WindowStyle Hidden
  if ($build.ExitCode -ne 0) { throw 'The WebApp build failed.' }
}

$port = 4174
$serverReady = $false
try {
  $response = Invoke-WebRequest -Uri "http://127.0.0.1:$port" -UseBasicParsing -TimeoutSec 1
  $serverReady = $response.Content -match 'Animation Director'
} catch {
  $serverReady = $false
}

if (-not $serverReady) {
  New-Item -ItemType Directory -Path $runtimePath -Force | Out-Null
  Start-Process -FilePath $nodePath `
    -ArgumentList $vitePath, 'preview', '--host', '127.0.0.1', '--port', "$port" `
    -WorkingDirectory $projectRoot `
    -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $runtimePath 'webapp-output.log') `
    -RedirectStandardError (Join-Path $runtimePath 'webapp-error.log') | Out-Null

  for ($attempt = 0; $attempt -lt 40; $attempt += 1) {
    Start-Sleep -Milliseconds 250
    try {
      $response = Invoke-WebRequest -Uri "http://127.0.0.1:$port" -UseBasicParsing -TimeoutSec 1
      if ($response.StatusCode -eq 200) {
        $serverReady = $true
        break
      }
    } catch {
      $serverReady = $false
    }
  }
}

if (-not $serverReady) {
  throw "The WebApp did not start on port $port. Check the .runtime logs."
}

if (-not $NoBrowser) {
  Start-Process "http://127.0.0.1:$port"
}
