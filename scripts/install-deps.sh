#!/usr/bin/env bash
# System packages needed to compile hermes-lite (GTK + WebKitGTK headers).
set -euo pipefail
sudo apt-get update
sudo apt-get install -y build-essential pkg-config libgtk-3-dev libwebkit2gtk-4.1-dev
