# Stitch the cards into the two images X can actually take.
#   card-stack.png  all three (1080x5760) - for the local gallery, too tall for X
#   card-x-1.png    cards 1+2 (1080x3840) - fits under X's 4096px edge limit
param([string]$Root)

Add-Type -AssemblyName System.Drawing

if (-not $Root) { $Root = Split-Path -Parent $PSScriptRoot }
$outDir = Join-Path $Root 'out'
$files = 1..3 | ForEach-Object { Join-Path $outDir "card-$_" }

foreach ($f in $files) {
  if (-not (Test-Path -LiteralPath "$f.png")) {
    Write-Error "missing $f.png - render the three cards first"
    exit 1
  }
}

function Join-Vertical {
  param([string[]]$Paths, [string]$Name)

  $imgs = @($Paths | ForEach-Object { [System.Drawing.Image]::FromFile($_) })
  try {
    [int]$w = 0
    [int]$h = 0
    foreach ($img in $imgs) {
      if ($img.Width -gt $w) { $w = $img.Width }
      $h = $h + $img.Height
    }
    $bmp = New-Object System.Drawing.Bitmap -ArgumentList $w, $h
    try {
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      try {
        $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $y = 0
        foreach ($img in $imgs) {
          $g.DrawImage($img, 0, $y, $img.Width, $img.Height)
          $y = $y + $img.Height
        }
      } finally { $g.Dispose() }
      $bmp.Save((Join-Path $outDir $Name), [System.Drawing.Imaging.ImageFormat]::Png)
    } finally { $bmp.Dispose() }
  } finally {
    foreach ($img in $imgs) { $img.Dispose() }
  }
  Write-Output ("{0}  {1}x{2}" -f $Name, $w, $h)
}

Join-Vertical -Paths @("$($files[0]).png", "$($files[1]).png", "$($files[2]).png") -Name 'card-stack.png'
Join-Vertical -Paths @("$($files[0]).png", "$($files[1]).png") -Name 'card-x-1.png'
