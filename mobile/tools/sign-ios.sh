#!/usr/bin/env bash
# Re-archive the exact assets tested in the simulator. This step is manual
# and only runs on an ephemeral hosted macOS runner with store credentials.
set -euo pipefail
umask 077
: "${IOS_DISTRIBUTION_P12_BASE64:?Missing Apple Distribution p12}"
: "${IOS_DISTRIBUTION_PASSWORD:?Missing certificate password}"
: "${IOS_PROFILE_BASE64:?Missing App Store provisioning profile}"
: "${IOS_TEAM_ID:?Missing Apple developer team ID}"
: "${BEEZERS_BUILD_NUMBER:?Specify a unique build number for store signing}"
: "${RUNNER_TEMP:?Use an isolated macOS runner}"
test "${RUNNER_ENVIRONMENT:-}" = github-hosted
tmp=$(mktemp -d "$RUNNER_TEMP/beezers-ios.XXXXXXXX")
keychain="$tmp/distribution.keychain-db"
profile=
cleanup(){
  if [[ -n "$profile" ]]; then rm -f -- "$profile"; fi
  security delete-keychain "$keychain" 2>/dev/null || true
  rm -rf -- "$tmp"
}
trap cleanup EXIT
printf '%s' "$IOS_DISTRIBUTION_P12_BASE64" | base64 -D > "$tmp/cert.p12"
printf '%s' "$IOS_PROFILE_BASE64" | base64 -D > "$tmp/bee.mobileprovision"
unset IOS_DISTRIBUTION_P12_BASE64 IOS_PROFILE_BASE64
pw=$(openssl rand -hex 32)
security create-keychain -p "$pw" "$keychain"
security unlock-keychain -p "$pw" "$keychain"
security set-keychain-settings -lut 3600 "$keychain"
security import "$tmp/cert.p12" -P "$IOS_DISTRIBUTION_PASSWORD" -A -t cert -f pkcs12 -k "$keychain"
unset IOS_DISTRIBUTION_PASSWORD
security set-key-partition-list -S apple-tool:,apple: -s -k "$pw" "$keychain" > /dev/null
security list-keychains -d user -s "$keychain"
security cms -D -i "$tmp/bee.mobileprovision" -o "$tmp/profile.plist"
uuid=$(python3 mobile/tools/export-options.py "$tmp")
profiles="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
mkdir -p "$profiles"
test ! -e "$profiles/$uuid.mobileprovision"
profile="$profiles/$uuid.mobileprovision"
cp "$tmp/bee.mobileprovision" "$profile"
xcodebuild -quiet -project mobile/ios/Beezers.xcodeproj -scheme Beezers -configuration Release \
  -destination 'generic/platform=iOS' -derivedDataPath "$tmp/Build" -archivePath "$tmp/Game.xcarchive" \
  CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM="$IOS_TEAM_ID" CODE_SIGN_IDENTITY="Apple Distribution" \
  PROVISIONING_PROFILE_SPECIFIER="$uuid" archive
xcodebuild -exportArchive -archivePath "$tmp/Game.xcarchive" -exportPath "$tmp/export" \
  -exportOptionsPlist "$tmp/Export.plist"
set -- "$tmp"/export/*.ipa
test "$#" -eq 1
ditto -xk "$1" "$tmp/inspect"
app="$tmp/inspect/Payload/Beezers.app"
codesign --verify --strict --deep "$app"
test "$(plutil -extract CFBundleIdentifier raw "$app/Info.plist")" = io.beezers.game
version=$(plutil -extract CFBundleShortVersionString raw "$app/Info.plist")
test "$version" = "$(node -p 'require("./artifacts/phone/build.json").version')"
test "$(plutil -extract CFBundleVersion raw "$app/Info.plist")" = "$(node -p 'require("./artifacts/phone/build.json").ios')"
python3 mobile/tools/check.py "$1"
out=artifacts/store/ios
mkdir -p "$out"
file="Beezers-iOS-$version-$BEEZERS_BUILD_NUMBER.ipa"
cp "$1" "$out/$file"
(cd "$out" && shasum -a 256 "$file" > SHA256SUMS)
