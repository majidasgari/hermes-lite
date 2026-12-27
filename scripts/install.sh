#!/usr/bin/env bash
# Build and install hermes-lite for the current user (no root needed).
set -euo pipefail
cd "$(dirname "$0")/.."

cargo build --release
install -Dm755 target/release/hermes-lite "$HOME/.local/bin/hermes-lite"
install -Dm644 assets/icon.svg "$HOME/.local/share/icons/hicolor/scalable/apps/hermes-lite.svg"
install -Dm644 assets/icon.png "$HOME/.local/share/icons/hicolor/512x512/apps/hermes-lite.png"
install -Dm644 assets/browser-icon.png "$HOME/.local/share/icons/hicolor/512x512/apps/hermes-lite-browser.png"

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
StartupWMClass=hermes-lite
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
StartupWMClass=hermes-lite-browser
NoDisplay=true
EOF

command -v kbuildsycoca6 >/dev/null && kbuildsycoca6 --noincremental >/dev/null 2>&1 || true
echo "installed: $(command -v hermes-lite || echo "$HOME/.local/bin/hermes-lite")"
