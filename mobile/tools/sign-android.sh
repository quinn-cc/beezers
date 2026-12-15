#!/usr/bin/env bash
# Sign only the release bundle, on an isolated runner. No store upload.
set -euo pipefail
umask 077
: "${ANDROID_KEYSTORE_BASE64:?Missing Android upload keystore}"
: "${ANDROID_KEY_ALIAS:?Missing key alias}"
: "${ANDROID_STORE_PASSWORD:?Missing keystore password}"
: "${ANDROID_KEY_PASSWORD:?Missing key password}"
: "${BEEZERS_BUILD_NUMBER:?Specify a unique build number for store signing}"
dir=$(mktemp -d "${RUNNER_TEMP:-/tmp}/beezers-upload.XXXXXXXX")
trap 'rm -rf -- "$dir"' EXIT
printf '%s' "$ANDROID_KEYSTORE_BASE64" | base64 --decode > "$dir/upload.jks"
unset ANDROID_KEYSTORE_BASE64
version=$(node -p 'require("./artifacts/phone/build.json").version')
node -e 'require("node:assert/strict").equal(require("./artifacts/phone/build.json").build,Number(process.env.BEEZERS_BUILD_NUMBER))'
input="artifacts/phones/android/Beezers-Android-$version-unsigned.aab"
out="artifacts/store/android"
mkdir -p "$out"
file="Beezers-Android-$version-$BEEZERS_BUILD_NUMBER.aab"
jarsigner -keystore "$dir/upload.jks" -storepass:env ANDROID_STORE_PASSWORD \
  -keypass:env ANDROID_KEY_PASSWORD -signedjar "$dir/$file" "$input" "$ANDROID_KEY_ALIAS"
jarsigner -verify -strict -keystore "$dir/upload.jks" -storepass:env ANDROID_STORE_PASSWORD \
  "$dir/$file" "$ANDROID_KEY_ALIAS"
python3 mobile/tools/check.py "$dir/$file"
cp "$dir/$file" "$out/"
(cd "$out" && sha256sum "$file" > SHA256SUMS)
