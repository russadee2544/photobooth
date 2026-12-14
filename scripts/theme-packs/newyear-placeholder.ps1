# Placeholder art for the New Year 1:1 + message receipt (80 mm) until the owner's frame and stickers arrive.
#   public/theme-packs/newyear/receipt-1-paper.png   576 x 720: border, photo area, two lines to write on
#   public/stickers/newyear/*.png                    sample stickers (black ink with a white edge for thermal paper)
# Usage: powershell -NoProfile -File scripts/theme-packs/newyear-placeholder.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$packDir = Join-Path $root 'public\theme-packs\newyear'
$stkDir = Join-Path $root 'public\stickers\newyear'
New-Item -ItemType Directory -Force $packDir, $stkDir | Out-Null

function New-Canvas([int]$w, [int]$h, [bool]$transparent) {
  $b = New-Object System.Drawing.Bitmap $w, $h, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($b)
  $g.SmoothingMode = 'AntiAlias'; $g.TextRenderingHint = 'AntiAliasGridFit'
  $g.Clear($(if ($transparent) { [System.Drawing.Color]::Transparent } else { [System.Drawing.Color]::White }))
  return @($b, $g)
}

# ---- paper -----------------------------------------------------------------------------------
$b, $g = New-Canvas 576 720 $false
$pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::Black), 3
$g.DrawRectangle($pen, 10, 10, 556, 700)
$dot = New-Object System.Drawing.Pen ([System.Drawing.Color]::Black), 2
$dot.DashStyle = 'Dot'
$g.DrawLine($dot, 48, 628, 528, 628)
$g.DrawLine($dot, 48, 676, 528, 676)
$f = New-Object System.Drawing.Font 'Segoe UI', 11, ([System.Drawing.FontStyle]::Bold)
$fmt = New-Object System.Drawing.StringFormat; $fmt.Alignment = 'Center'
$g.DrawString('BAANMAI AI-OON  ·  2027', $f, [System.Drawing.Brushes]::Black, (New-Object System.Drawing.RectangleF 0, 686, 576, 22), $fmt)
$b.Save((Join-Path $packDir 'receipt-1-paper.png'), [System.Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $b.Dispose()

# ---- stickers --------------------------------------------------------------------------------
function Save-Path($name, [int]$w, [int]$h, $path) {
  $b, $g = New-Canvas $w $h $true
  $edge = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), 10; $edge.LineJoin = 'Round'
  $g.DrawPath($edge, $path); $g.FillPath([System.Drawing.Brushes]::Black, $path)
  $b.Save((Join-Path $stkDir "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $b.Dispose()
}
function Text-Path([string]$text, [string]$font, [int]$style, [float]$size, [int]$w, [int]$h) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $fmt = New-Object System.Drawing.StringFormat; $fmt.Alignment = 'Center'; $fmt.LineAlignment = 'Center'
  $p.AddString($text, (New-Object System.Drawing.FontFamily $font), $style, $size, (New-Object System.Drawing.RectangleF 0, 0, $w, $h), $fmt)
  return $p
}
function Star-Path([float]$cx, [float]$cy, [float]$ro, [float]$ri, [int]$n) {
  $pts = for ($i = 0; $i -lt $n * 2; $i++) {
    $r = if ($i % 2) { $ri } else { $ro }; $a = [Math]::PI * $i / $n - [Math]::PI / 2
    New-Object System.Drawing.PointF ($cx + $r * [Math]::Cos($a)), ($cy + $r * [Math]::Sin($a))
  }
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath; $p.AddPolygon([System.Drawing.PointF[]]$pts); return $p
}

Save-Path 'happy-new-year' 900 260 (Text-Path 'Happy New Year' 'Segoe Script' 1 110 900 260)
Save-Path 'sawasdee-2570' 900 240 (Text-Path 'สวัสดีปีใหม่ 2570' 'Leelawadee UI' 1 100 900 240)
Save-Path 'year-2027' 700 300 (Text-Path '2027' 'Arial Black' 0 210 700 300)
Save-Path 'star' 300 300 (Star-Path 150 158 135 58 5)
Save-Path 'sparkle' 300 300 (Star-Path 150 150 140 28 4)
$heart = New-Object System.Drawing.Drawing2D.GraphicsPath
$heart.AddBezier(150, 270, 20, 180, 10, 60, 90, 40); $heart.AddBezier(90, 40, 130, 30, 150, 70, 150, 90)
$heart.AddBezier(150, 90, 150, 70, 170, 30, 210, 40); $heart.AddBezier(210, 40, 290, 60, 280, 180, 150, 270)
Save-Path 'heart' 300 300 $heart
$burst = New-Object System.Drawing.Drawing2D.GraphicsPath
for ($i = 0; $i -lt 12; $i++) { $a = [Math]::PI * 2 * $i / 12
  $burst.AddEllipse([float](150 + 115 * [Math]::Cos($a) - 13), [float](150 + 115 * [Math]::Sin($a) - 13), 26, 26)
  $burst.AddEllipse([float](150 + 70 * [Math]::Cos($a + 0.26) - 9), [float](150 + 70 * [Math]::Sin($a + 0.26) - 9), 18, 18) }
$burst.AddEllipse(130, 130, 40, 40)
Save-Path 'firework' 300 300 $burst
'placeholder art written'
