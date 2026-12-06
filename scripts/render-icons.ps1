# Renders the extension icons from assets/logo.svg (Windows).
# Uses headless Chrome or Edge to rasterize at 512 px, then System.Drawing to downscale.
# Usage: pwsh scripts/render-icons.ps1
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$browser = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $browser) { throw "Chrome or Edge not found" }

$tmp = Join-Path ([System.IO.Path]::GetTempPath()) "twilight-icons"
New-Item -ItemType Directory -Force $tmp | Out-Null

function Render-Master([string]$svg, [string]$png) {
    $html = Join-Path $tmp "page.html"
    $uri = ([System.Uri](Resolve-Path $svg).Path).AbsoluteUri
    "<!DOCTYPE html><html><head><style>html,body{margin:0;background:transparent}img{width:512px;height:512px;display:block}</style></head><body><img src='$uri'></body></html>" |
        Set-Content -Encoding utf8 $html
    & $browser --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 `
        --default-background-color=00000000 --window-size=512,512 `
        --allow-file-access-from-files "--screenshot=$png" ([System.Uri]$html).AbsoluteUri 2>$null | Out-Null
    if (-not (Test-Path $png)) { throw "Render failed: $svg" }
}

function Resize-Png([string]$src, [int]$size, [string]$out) {
    $img = [System.Drawing.Image]::FromFile($src)
    $bmp = New-Object System.Drawing.Bitmap $size, $size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = 'HighQualityBicubic'
    $g.SmoothingMode = 'HighQuality'
    $g.PixelOffsetMode = 'HighQuality'
    $g.CompositingQuality = 'HighQuality'
    $g.DrawImage($img, 0, 0, $size, $size)
    $g.Dispose(); $img.Dispose()
    $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
}

$master = Join-Path $tmp "logo-512.png"
Remove-Item $master -ErrorAction SilentlyContinue
Render-Master (Join-Path $root "assets/logo.svg") $master
$iconDir = Join-Path $root "icons"
New-Item -ItemType Directory -Force $iconDir | Out-Null
foreach ($size in 16, 32, 48, 128) {
    Resize-Png $master $size (Join-Path $iconDir "icon-$size.png")
}
Copy-Item $master (Join-Path $root "assets/logo-512.png")
Write-Host "Icons written to $iconDir"
