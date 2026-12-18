param([switch]$SkipBrowser)
$ErrorActionPreference = 'Stop'
$appRoot = Split-Path $PSScriptRoot -Parent
if ($env:FIGURE_DATA_DIR) { $env:FIGURE_DATA_DIR = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($env:FIGURE_DATA_DIR) }
$dataRoot = Join-Path $appRoot '.data'
New-Item -ItemType Directory -Path $dataRoot -Force | Out-Null
$launchLog = Join-Path $dataRoot 'launcher.log'
function Write-LaunchLog([string]$message) {
    Add-Content -LiteralPath $launchLog -Value ((Get-Date -Format o) + ' ' + $message) -Encoding UTF8
}
# Serialize double-clicks and the login launcher. Never terminate another port owner.
$mutex = New-Object System.Threading.Mutex($false, 'Local\FigureStudio-47831-Launcher')
$locked = $false
try {
    try { $locked = $mutex.WaitOne(45000) } catch [System.Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { throw 'Another Cevris Plot launcher is still starting. Please retry shortly.' }
    Write-LaunchLog ('Launch requested. Background=' + $SkipBrowser.IsPresent)
    $configPath = Join-Path $appRoot '.runtime/runtime.json'
    $runtimeConfig = if (Test-Path -LiteralPath $configPath) { Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json } else { $null }
    $nodeExe = if ($runtimeConfig -and $runtimeConfig.node) { $runtimeConfig.node } elseif ($env:FIGURE_NODE) { $env:FIGURE_NODE } else { Join-Path $appRoot '.runtime\node\node.exe' }
    if (![IO.Path]::IsPathRooted($nodeExe)) { $nodeExe = Join-Path $appRoot $nodeExe }
    if (!(Test-Path -LiteralPath $nodeExe)) {
        $command = Get-Command node -ErrorAction SilentlyContinue
        if ($command) { $nodeExe = $command.Source } else { throw 'Run first-install.cmd once before starting the app.' }
    }
    if (!(Test-Path -LiteralPath (Join-Path $appRoot 'build\app.js'))) { throw 'Run first-install.cmd to build the application.' }
    $selector = Join-Path $PSScriptRoot 'local-service.mjs'
    $selection = & $nodeExe $selector select
    if ($LASTEXITCODE -ne 0 -or !$selection) { throw 'Cannot select the local service port. Check FIGURE_PORT and Node 24.' }
    $service = $selection | ConvertFrom-Json
    $baseUrl = 'http://127.0.0.1:' + $service.port
    Write-LaunchLog ('Selected local URL: ' + $baseUrl)
    if (!$service.running) {
    $previousPort = [Environment]::GetEnvironmentVariable('FIGURE_PORT', 'Process')
    try {
        $env:FIGURE_PORT = [string]$service.port
        $process = Start-Process -FilePath $nodeExe -ArgumentList @('server/index.mjs') -WorkingDirectory $appRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $dataRoot 'server.log') -RedirectStandardError (Join-Path $dataRoot 'server-error.log')
    } finally { [Environment]::SetEnvironmentVariable('FIGURE_PORT', $previousPort, 'Process') }
    $process.Id | Set-Content -LiteralPath (Join-Path $dataRoot 'server.pid')
    Write-LaunchLog ('Started local server PID ' + $process.Id)
    } else { Write-LaunchLog 'Existing local service is ready; no duplicate process started.' }
    $ready = & $nodeExe $selector wait $service.port
    if ($LASTEXITCODE -ne 0 -or $ready -ne $baseUrl) { throw 'Service not ready. Check .data/server-error.log.' }
    Write-LaunchLog ('Local service ready: ' + $baseUrl)
if (!$SkipBrowser) { Start-Process $baseUrl }
Write-Output $baseUrl
} catch {
    Write-LaunchLog ('ERROR: ' + $_.Exception.Message)
    throw
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
