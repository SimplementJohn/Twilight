# Generates the PNG icons of both extensions (Windows, System.Drawing).
# Usage: pwsh scripts/make-icons.ps1
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$bg = [System.Drawing.ColorTranslator]::FromHtml('#191919')
$border = [System.Drawing.ColorTranslator]::FromHtml('#303030')
$fg = [System.Drawing.ColorTranslator]::FromHtml('#EFEFEF')

function New-RoundedRect([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $p.AddArc($x, $y, $d, $d, 180, 90)
    $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $p.CloseFigure()
    return $p
}

function New-Icon([int]$size, [string]$kind, [string]$out) {
    $bmp = New-Object System.Drawing.Bitmap $size, $size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.Clear([System.Drawing.Color]::Transparent)

    $s = [float]$size
    $rect = New-RoundedRect 0 0 ($s - 1) ($s - 1) ($s * 0.22)
    $g.FillPath((New-Object System.Drawing.SolidBrush $bg), $rect)
    $penW = [Math]::Max(1, $s / 32)
    $g.DrawPath((New-Object System.Drawing.Pen $border, $penW), $rect)

    $fgBrush = New-Object System.Drawing.SolidBrush $fg
    if ($kind -eq 'moon') {
        # Crescent: light disc minus an offset dark disc.
        $d = $s * 0.56
        $x = ($s - $d) / 2
        $g.FillEllipse($fgBrush, $x, $x, $d, $d)
        $g.FillEllipse((New-Object System.Drawing.SolidBrush $bg), $x + $d * 0.32, $x - $d * 0.14, $d, $d)
    }
    else {
        # Eyedropper: rotated body + bulb + drop.
        $state = $g.Save()
        $g.TranslateTransform($s / 2, $s / 2)
        $g.RotateTransform(45)
        $w = $s * 0.14
        $g.FillRectangle($fgBrush, -$w / 2, -$s * 0.12, $w, $s * 0.36)        # tube
        $g.FillRectangle($fgBrush, -$w * 1.2, -$s * 0.17, $w * 2.4, $s * 0.07) # collar
        $g.FillEllipse($fgBrush, -$w * 0.95, -$s * 0.36, $w * 1.9, $s * 0.22)  # bulb
        $tip = [System.Drawing.PointF[]]@(
            (New-Object System.Drawing.PointF (-$w / 2), ($s * 0.24)),
            (New-Object System.Drawing.PointF ($w / 2), ($s * 0.24)),
            (New-Object System.Drawing.PointF 0, ($s * 0.33))
        )
        $g.FillPolygon($fgBrush, $tip)
        $g.Restore($state)
    }

    $g.Dispose()
    $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
}

foreach ($ext in @(@{ dir = 'dark-theme'; kind = 'moon' }, @{ dir = 'color-picker'; kind = 'dropper' })) {
    $iconDir = Join-Path $root "$($ext.dir)/icons"
    New-Item -ItemType Directory -Force $iconDir | Out-Null
    foreach ($size in 16, 32, 48, 128) {
        New-Icon $size $ext.kind (Join-Path $iconDir "icon-$size.png")
    }
    Write-Host "Icons written to $iconDir"
}
