#!/usr/bin/env bash
# Build and install hermes-lite for the current user (no root needed).
set -euo pipefail
cd "$(dirname "$0")/.."

cargo build --release
install -Dm755 target/release/hermes-lite "$HOME/.local/bin/hermes-lite"
install -Dm644 assets/icon.svg "$HOME/.local/share/icons/hicolor/scalable/apps/hermes-lite.svg"
install -Dm644 assets/icon.png "$HOME/.local/share/icons/hicolor/512x512/apps/hermes-lite.png"
install -Dm644 assets/browser-icon.png "$HOME/.local/share/icons/hicolor/512x512/apps/hermes-lite-browser.png"
if command -v python3 >/dev/null; then
  python3 - "$HOME/.local/share/icons/hicolor" <<'PY' || true
import os, sys
try:
    from PIL import Image
except Exception:
    sys.exit(0)
base = sys.argv[1]
sizes = [16, 22, 24, 32, 48, 64, 96, 128, 256]
for src, name in [("assets/icon.png", "hermes-lite"), ("assets/browser-icon.png", "hermes-lite-browser")]:
    if not os.path.exists(src):
        continue
    im = Image.open(src).convert("RGBA")
    for s in sizes:
        out_dir = os.path.join(base, f"{s}x{s}", "apps")
        os.makedirs(out_dir, exist_ok=True)
        im.resize((s, s), Image.Resampling.LANCZOS).save(os.path.join(out_dir, f"{name}.png"))
        s2 = s * 2
        if s2 <= 512:
            out_dir2 = os.path.join(base, f"{s}x{s}@2", "apps")
            os.makedirs(out_dir2, exist_ok=True)
            im.resize((s2, s2), Image.Resampling.LANCZOS).save(os.path.join(out_dir2, f"{name}.png"))
PY
fi

DESKTOP="$HOME/.local/share/applications/ac.najm.hermes-lite.desktop"
install -d "$(dirname "$DESKTOP")"
cat > "$DESKTOP" <<'EOF'
[Desktop Entry]
Type=Application
Name=Hermes Lite
Comment=Lightweight Hermes Agent chat client
Exec=hermes-lite
Icon=hermes-lite
Terminal=false
Categories=Utility;Development;
StartupWMClass=ac.najm.hermes-lite
EOF

BROWSER="$HOME/.local/share/applications/ac.najm.hermes-lite-browser.desktop"
cat > "$BROWSER" <<'EOF'
[Desktop Entry]
Type=Application
Name=Hermes Browser
Name[fa]=مرورگر هرمس
Comment=Open links in the Hermes browser window (hermes-lite)
Exec=hermes-lite %u
Icon=hermes-lite-browser
Terminal=false
Categories=Network;WebBrowser;
MimeType=text/html;x-scheme-handler/http;x-scheme-handler/https;x-scheme-handler/about;
StartupWMClass=ac.najm.hermes-lite-browser
NoDisplay=true
EOF

command -v update-desktop-database >/dev/null && update-desktop-database "$HOME/.local/share/applications" >/dev/null 2>&1 || true
command -v kbuildsycoca6 >/dev/null && kbuildsycoca6 --noincremental >/dev/null 2>&1 || true
echo "installed: $(command -v hermes-lite || echo "$HOME/.local/bin/hermes-lite")"
