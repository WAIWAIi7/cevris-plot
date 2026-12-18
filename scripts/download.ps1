# Prefer Node/OpenSSL. Windows TLS is used only before Node is available.
function Get-DownloadNode {
    $candidates = @($env:FIGURE_NODE, $script:CevrisNode)
    if ($PSScriptRoot) { $candidates += Join-Path $PSScriptRoot '../.runtime/node/node.exe' }
    $command = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($command) { $candidates += $command.Source }
    foreach ($candidate in $candidates) {
        if (!$candidate -or !(Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
        # Node 16+ can run the dependency-free bootstrap modules. Reject obsolete
        # executables without invoking them. The app still installs Node 24.
        $version = [Diagnostics.FileVersionInfo]::GetVersionInfo((Resolve-Path -LiteralPath $candidate).Path)
        if ($version.FileMajorPart -ge 16) { return $version.FileName }
    }
    return $null
}
function Get-CevrisFileSHA256([string]$Path) {
    # A nested Windows PowerShell 5.1 process may inherit a PowerShell 7
    # module search path without Get-FileHash. .NET is available in both.
    $resolved = (Resolve-Path -LiteralPath $Path -ErrorAction Stop).Path
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try {
        $file = [IO.File]::OpenRead($resolved)
        try { return [BitConverter]::ToString($algorithm.ComputeHash($file)).Replace('-', '') }
        finally { $file.Dispose() }
    } finally { $algorithm.Dispose() }
}
function Test-SHA256([string]$Path, [string]$Expected) {
    if (!(Test-Path -LiteralPath $Path)) { return $false }
    if (!$Expected) { return $true }
    return (Get-CevrisFileSHA256 $Path) -eq $Expected
}
function Get-OfficialFile([string]$Uri, [string]$Destination, [string]$SHA256 = '') {
    if ($SHA256 -and (Test-SHA256 $Destination $SHA256)) { Write-Host ('Using verified cache: ' + [IO.Path]::GetFileName($Destination)); return }
    $downloadNode = Get-DownloadNode
    $downloader = if ($script:CevrisDownloader) { $script:CevrisDownloader } else { Join-Path $PSScriptRoot 'download.mjs' }
    if ($downloadNode -and (Test-Path -LiteralPath $downloader)) {
        Write-Host ('Downloading with Node/OpenSSL: ' + ([Uri]$Uri).Host)
        & $downloadNode $downloader $Uri $Destination $SHA256
        if ($LASTEXITCODE -ne 0) { throw ('Node download failed: ' + ([Uri]$Uri).Host + '. See log or supply a verified preloaded archive.') }
        if (!(Test-SHA256 $Destination $SHA256)) { throw 'Node did not produce the expected verified download.' }
        return
    }
    $temporary = $Destination + '.' + [guid]::NewGuid().ToString('N') + '.part'
    try {
        $downloaded = $false
        $curlCommand = Get-Command curl.exe -ErrorAction SilentlyContinue
        if ($curlCommand) {
            for ($attempt = 1; $attempt -le 2; $attempt++) {
                & $curlCommand.Source --fail --location --proto '=https' --proto-redir '=https' --max-redirs 5 --silent --show-error --connect-timeout 15 --max-time 180 --output $temporary $Uri
                if ($LASTEXITCODE -eq 0) { $downloaded = $true; break }
            }
        }
        if (!$downloaded) { Invoke-WebRequest -UseBasicParsing -Uri $Uri -OutFile $temporary -TimeoutSec 180 }
        if (!(Test-SHA256 $temporary $SHA256)) { throw 'Download SHA-256 mismatch.' }
        Move-Item -LiteralPath $temporary -Destination $Destination -Force
    } catch { throw ('Download failed. Set FIGURE_NODE to an existing node.exe or supply -NodeArchive / preloaded files. ' + $_.Exception.Message) }
    finally { if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force } }
}
