#!/usr/bin/env bash
# Run from the repository root after npm run phone:build.
set -euo pipefail
root="$PWD/artifacts/xcode"
out="$PWD/artifacts/phones/ios"
version=$(node -p 'require("./artifacts/phone/build.json").version')
target="$root/Beezers.xcarchive"
mkdir -p "$root" "$out"
xcodebuild -version
sdk=$(xcrun --sdk iphoneos --show-sdk-version)
test "${sdk%%.*}" -ge 26
common=(-project mobile/ios/Beezers.xcodeproj -scheme Beezers -derivedDataPath "$root/Build")
plutil -lint mobile/ios/Beezers/Info.plist mobile/ios/Beezers/PrivacyInfo.xcprivacy
xcodebuild "${common[@]}" -quiet -configuration Release -destination 'generic/platform=iOS' \
    -archivePath "$target" CODE_SIGNING_ALLOWED=NO archive
product="$target/Products/Applications/Beezers.app"
test "$(plutil -extract CFBundleIdentifier raw "$product/Info.plist")" = 'io.beezers.game'
test "$(plutil -extract CFBundleShortVersionString raw "$product/Info.plist")" = "$version"
xcrun lipo "$product/Beezers" -verify_arch arm64
archive="$out/Beezers-iOS-$version-unsigned.xcarchive.zip"
ditto -c -k --norsrc --keepParent "$target" "$archive"
xcodebuild "${common[@]}" -quiet -configuration Debug -destination 'generic/platform=iOS Simulator' \
    ONLY_ACTIVE_ARCH=NO build
sim="$root/Build/Build/Products/Debug-iphonesimulator/Beezers.app"
test -x "$sim/Beezers"
appzip="$out/Beezers-iPhone-$version-simulator.zip"
ditto -c -k --norsrc --keepParent "$sim" "$appzip"
python3 mobile/tools/check.py "$archive" "$appzip"
(cd "$out" && shasum -a 256 ./*.zip > SHA256SUMS)
