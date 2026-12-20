# Build and install hermes-lite for the current user (no admin needed).
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$rel = Join-Path $root "target\release"
$exe = Join-Path $rel "hermes-lite.exe"
if (-not (Test-Path $exe)) {
    throw "Build first: cargo build --release (missing $exe)"
}
$dest = Join-Path $env:LOCALAPPDATA "Programs\hermes-lite"
New-Item -ItemType Directory -Force -Path $dest | Out-Null

# Stop a running instance so the files are not locked (it hides to the tray otherwise).
Get-Process hermes-lite -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue

Copy-Item $exe $dest -Force
$loader = Join-Path $rel "WebView2Loader.dll"
if (-not (Test-Path $loader)) {
    $loader = Get-ChildItem (Join-Path $env:USERPROFILE ".cargo\registry\src") -Recurse -Filter "WebView2Loader.dll" -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match '\\x64\\' } | Select-Object -First 1 -ExpandProperty FullName
}
if ($loader -and (Test-Path $loader)) { Copy-Item $loader $dest -Force }
$cli = Join-Path $rel "tinyasr-cli.exe"
if (Test-Path $cli) { Copy-Item $cli $dest -Force }

# Shortcut icon generated from the app icon.
$ico = Join-Path $dest "hermes-lite.ico"
try {
    Add-Type -AssemblyName System.Drawing
    $src = [System.Drawing.Image]::FromFile((Join-Path $root "assets\icon.png"))
    $bmp = New-Object System.Drawing.Bitmap $src, 256, 256
    $icon = [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
    $fs = [System.IO.File]::Create($ico)
    $icon.Save($fs)
    $fs.Close()
} catch { $ico = Join-Path $dest "hermes-lite.exe" }

$startMenu = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
New-Item -ItemType Directory -Force -Path $startMenu | Out-Null
$shell = New-Object -ComObject WScript.Shell
$lnk = $shell.CreateShortcut((Join-Path $startMenu "Hermes Lite.lnk"))
$lnk.TargetPath = Join-Path $dest "hermes-lite.exe"
$lnk.WorkingDirectory = $dest
$lnk.IconLocation = "$ico,0"
$lnk.Description = "Hermes Lite - lightweight Hermes Agent chat client"
$lnk.Save()

Write-Output "installed: $(Join-Path $dest 'hermes-lite.exe')"
