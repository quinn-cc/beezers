#!/usr/bin/env bash
set -euo pipefail
: "${ANDROID_HOME:?Set ANDROID_HOME to your Android SDK}"
version=$(node -p 'require("./artifacts/phone/build.json").version')
out="$PWD/artifacts/phones/android"
mkdir -p "$out"
(cd mobile/android && ./gradlew --no-daemon :app:assembleDebug :app:bundleRelease :app:lintRelease)
apk="$out/Beezers-Android-$version-debug.apk"
aab="$out/Beezers-Android-$version-unsigned.aab"
cp mobile/android/app/build/outputs/apk/debug/app-debug.apk "$apk"
cp mobile/android/app/build/outputs/bundle/release/app-release.aab "$aab"
tools=$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)
"$tools/apksigner" verify "$apk"
"$tools/aapt" dump badging "$apk" > "$out/manifest.txt"
grep "targetSdkVersion:'36'" "$out/manifest.txt"
grep "package: name='io.beezers.game.debug'" "$out/manifest.txt"
python3 mobile/tools/check.py "$apk" "$aab"
cp artifacts/phone/Play-Icon.png "$out/"
(cd "$out" && sha256sum *.apk *.aab > SHA256SUMS)
