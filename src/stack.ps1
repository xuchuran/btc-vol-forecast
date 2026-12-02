# Stitch card-1..3.png into one tall image: the X version, three parts read top
# to bottom inside a single post instead of three tiles the grid crops apart.
param([string]$Root)

Add-Type -AssemblyName System.Drawing

if (-not $Root) { $Root = Split-Path -Parent $PSScriptRoot }
$outDir = Join-Path $Root 'out'
$files = 1..3 | ForEach-Object { Join-Path $outDir "card-$_.png" }

foreach ($f in $files) {
  if (-not (Test-Path -LiteralPath $f)) {
    Write-Error "missing $f - render the three cards first"
    exit 1
  }
}

$imgs = @($files | ForEach-Object { [System.Drawing.Image]::FromFile($_) })
try {
  $w = $imgs[0].Width
  $h = ($imgs | Measure-Object -Property Height -Sum).Sum
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  try {
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    try {
      $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $y = 0
      foreach ($img in $imgs) {
        $g.DrawImage($img, 0, $y, $img.Width, $img.Height)
        $y += $img.Height
      }
    } finally { $g.Dispose() }
    $target = Join-Path $outDir 'card-stack.png'
    $bmp.Save($target, [System.Drawing.Imaging.ImageFormat]::Png)
  } finally { $bmp.Dispose() }
} finally {
  foreach ($img in $imgs) { $img.Dispose() }
}

Write-Output ("card-stack.png  {0}x{1}" -f $w, $h)
