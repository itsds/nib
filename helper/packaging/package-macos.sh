#!/usr/bin/env bash
# Builds Nib Helper.app (one program for Apple silicon and Intel, ad-hoc
# signed: no Apple account) and zips it: dist/nib-helper-<version>-macos.zip.
# Runs on macOS with Go and Xcode's command line tools (CI: helper-macos).
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(sed -n 's/^const Version = "\(.*\)"$/\1/p' internal/version/version.go)
dist=dist
app="$dist/Nib Helper.app"
rm -rf "$dist"
mkdir -p "$app/Contents/MacOS"

export CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET=12.0
for arch in arm64 amd64; do
  GOOS=darwin GOARCH=$arch go build -trimpath -ldflags "-s -w" -o "$dist/nib-helper-$arch" ./cmd/nib-helper
done
lipo -create -output "$app/Contents/MacOS/nib-helper" "$dist/nib-helper-arm64" "$dist/nib-helper-amd64"
rm "$dist/nib-helper-arm64" "$dist/nib-helper-amd64"

sed "s/@VERSION@/$version/g" packaging/macos/Info.plist >"$app/Contents/Info.plist"
plutil -lint "$app/Contents/Info.plist"

# Ad-hoc signing: Apple silicon runs only signed code, and Accessibility
# remembers the app by it. A new build is a new signature: macOS asks for
# Accessibility again after an update (DSK-44, docs/USAGE.md).
codesign --force --sign - --identifier com.itsds.nib.helper "$app"
codesign --verify --strict --verbose=2 "$app"
lipo -archs "$app/Contents/MacOS/nib-helper"

(cd "$dist" && ditto -c -k --keepParent "Nib Helper.app" "nib-helper-$version-macos.zip")
echo "$dist/nib-helper-$version-macos.zip"
