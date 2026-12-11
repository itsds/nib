#!/usr/bin/env bash
# Builds nib-helper.exe (64-bit; Windows on Arm runs it too) as a GUI
# program, so no console window opens at login, and zips it:
# dist/nib-helper-<version>-windows.zip. Runs anywhere Go and Python run
# (CI: helper-windows).
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(sed -n 's/^const Version = "\(.*\)"$/\1/p' internal/version/version.go)
dist=dist
rm -rf "$dist"
mkdir -p "$dist"

GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-H=windowsgui -s -w" -o "$dist/nib-helper.exe" ./cmd/nib-helper

py=python3
command -v "$py" >/dev/null 2>&1 || py=python
(cd "$dist" && "$py" -m zipfile -c "nib-helper-$version-windows.zip" nib-helper.exe)
echo "$dist/nib-helper-$version-windows.zip"
