# Twilight companion installer (Windows, current user only, no admin needed).
# Installs what is missing (Python, yt-dlp, ffmpeg via winget / pip) and registers the
# native messaging host for Chrome, Edge, Brave and Firefox.
#   pwsh companion/install.ps1              install / update
#   pwsh companion/install.ps1 -Uninstall   remove everything
# The popup also generates a one-click "Twilight-compagnon.cmd" that embeds this script and
# the companion ($EmbeddedPy, base64): no param() block so it can run through Invoke-Expression.
$Uninstall = $args -contains '-Uninstall'
$ErrorActionPreference = 'Stop'

$name    = 'com.twilight.companion'
$extId   = 'kldhlidooefjkamphngkbpdoblopobic'   # fixed by the "key" in manifest.json
$geckoId = 'twilight@local'
$dest    = Join-Path $env:LOCALAPPDATA 'Twilight\companion'
$regRoots = @{
    Chrome  = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts'
    Edge    = 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts'
    Brave   = 'HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts'
    Firefox = 'HKCU:\Software\Mozilla\NativeMessagingHosts'
}

function Step($text) { Write-Host "`n> $text" -ForegroundColor Cyan }

if ($Uninstall) {
    foreach ($root in $regRoots.Values) {
        $key = Join-Path $root $name
        if (Test-Path $key) { Remove-Item $key -Recurse -Force }
    }
    if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }
    Write-Host 'Compagnon Twilight supprime.'
    return
}

function Update-PathFromRegistry {
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user    = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = "$machine;$user;$env:LOCALAPPDATA\Microsoft\WinGet\Links"
}

function Find-Python {
    $candidates = @()
    foreach ($cmd in 'python', 'py') {
        $c = Get-Command $cmd -ErrorAction SilentlyContinue
        if ($c) { $candidates += $c.Source }
    }
    $candidates += Get-ChildItem "$env:LOCALAPPDATA\Programs\Python\Python3*\python.exe" -ErrorAction SilentlyContinue |
        Sort-Object FullName -Descending | ForEach-Object FullName
    foreach ($p in $candidates) {
        # Skip the Microsoft Store alias (WindowsApps\python.exe), which only opens the Store.
        try {
            $exe = & $p -c "import sys; print(sys.executable) if sys.version_info >= (3, 9) else None" 2>$null
            if ($LASTEXITCODE -eq 0 -and $exe) { return ($exe | Select-Object -Last 1).Trim() }
        } catch {}
    }
    return $null
}

function Install-WithWinget($id, $label) {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        throw "$label introuvable et winget absent. Installez $label puis relancez."
    }
    Write-Host "Installation de $label (winget)..."
    winget install -e --id $id --scope user --silent --accept-package-agreements --accept-source-agreements | Out-Host
    if ($LASTEXITCODE -ne 0) {
        # Some packages have no per-user installer: retry with the default scope.
        winget install -e --id $id --silent --accept-package-agreements --accept-source-agreements | Out-Host
    }
    Update-PathFromRegistry
}

# Python
Step 'Python'
$python = Find-Python
if (-not $python) {
    Install-WithWinget 'Python.Python.3.12' 'Python 3'
    $python = Find-Python
    if (-not $python) { throw 'Python 3 toujours introuvable apres installation. Redemarrez la session puis relancez.' }
}
Write-Host "OK : $python"

# yt-dlp (always upgraded: YouTube breaks old versions)
Step 'yt-dlp'
& $python -m pip install --user --upgrade --disable-pip-version-check --quiet yt-dlp
if ($LASTEXITCODE -ne 0) { throw 'Echec de pip install yt-dlp.' }
$ytv = & $python -c "import yt_dlp; print(yt_dlp.version.__version__)"
Write-Host "OK : yt-dlp $ytv"

# ffmpeg (merges video + audio into one MP4)
Step 'ffmpeg'
Update-PathFromRegistry
$ffmpeg = Get-Command ffmpeg -ErrorAction SilentlyContinue
if (-not $ffmpeg) {
    try { Install-WithWinget 'Gyan.FFmpeg' 'ffmpeg' } catch { Write-Warning $_ }
    $ffmpeg = Get-Command ffmpeg -ErrorAction SilentlyContinue
}
if ($ffmpeg) { Write-Host "OK : $($ffmpeg.Source)" }
else { Write-Warning 'ffmpeg absent : les videos dont le son est separe ne seront pas fusionnees.' }

# Deno: JavaScript runtime yt-dlp uses for YouTube (without it some formats are missing)
Step 'Deno (YouTube)'
$deno = Get-Command deno -ErrorAction SilentlyContinue
if (-not $deno) {
    try { Install-WithWinget 'DenoLand.Deno' 'Deno' } catch { Write-Warning $_ }
    $deno = Get-Command deno -ErrorAction SilentlyContinue
}
if ($deno) { Write-Host "OK : $($deno.Source)" }
else { Write-Warning 'Deno absent : certains formats YouTube peuvent manquer.' }

# Files
Step 'Compagnon'
New-Item -ItemType Directory -Force $dest | Out-Null
$pyDest = Join-Path $dest 'twilight_companion.py'
if ($EmbeddedPy) {
    [IO.File]::WriteAllBytes($pyDest, [Convert]::FromBase64String($EmbeddedPy))
} else {
    Copy-Item (Join-Path $PSScriptRoot 'twilight_companion.py') $pyDest -Force
}
# The browser starts the host with its own environment: give it ffmpeg's folder explicitly.
$extra = @($ffmpeg, $deno) | Where-Object { $_ } | ForEach-Object { Split-Path $_.Source } | Select-Object -Unique
$pathLine = if ($extra) { "set `"PATH=$($extra -join ';');%PATH%`"`r`n" } else { '' }
$bat = Join-Path $dest 'twilight_companion.bat'
"@echo off`r`n$pathLine`"$python`" -u `"%~dp0twilight_companion.py`" %*`r`n" | Set-Content -Encoding ascii $bat

$chromium = [ordered]@{
    name            = $name
    description     = 'Twilight companion (yt-dlp)'
    path            = $bat
    type            = 'stdio'
    allowed_origins = @("chrome-extension://$extId/")
}
$firefox = [ordered]@{
    name               = $name
    description        = 'Twilight companion (yt-dlp)'
    path               = $bat
    type               = 'stdio'
    allowed_extensions = @($geckoId)
}
$chromiumJson = Join-Path $dest "$name.json"
$firefoxJson  = Join-Path $dest "$name.firefox.json"
$chromium | ConvertTo-Json | Set-Content -Encoding utf8 $chromiumJson
$firefox  | ConvertTo-Json | Set-Content -Encoding utf8 $firefoxJson

# Registry (HKCU: current user only)
foreach ($browser in $regRoots.Keys) {
    $key = Join-Path $regRoots[$browser] $name
    New-Item -Path $key -Force | Out-Null
    $manifest = if ($browser -eq 'Firefox') { $firefoxJson } else { $chromiumJson }
    Set-Item -Path $key -Value $manifest
}

Write-Host "`nCompagnon Twilight installe dans $dest" -ForegroundColor Green
Write-Host 'Revenez dans le navigateur : le popup Twilight le detecte tout seul.'
