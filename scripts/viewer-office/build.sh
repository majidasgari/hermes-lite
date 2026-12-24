#!/bin/sh
# Build vendor/viewer/office with scripts/viewer-office/build.mjs (esbuild API + xlsx RTL paint patch).
set -eu
exec node "$(dirname "$0")/build.mjs"
