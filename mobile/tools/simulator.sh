#!/usr/bin/env bash
set -euo pipefail
out="$PWD/artifacts/smoke"
mkdir -p "$out"
xcrun simctl list -j devices available > "$out/phones.json"
id=$(python3 - "$out/phones.json" <<'PY'
import json, sys
devices = json.load(open(sys.argv[1]))["devices"]
phones = [(tuple(map(int, key.split("iOS-")[-1].split("-"))), item["name"], item["udid"])
          for key, group in devices.items() if "SimRuntime.iOS-" in key
          for item in group if item["name"].startswith("iPhone")]
if not phones:
    raise ValueError("No iPhone simulator available")
print(max(phones)[2])
PY
)
app="artifacts/xcode/Build/Build/Products/Debug-iphonesimulator/Beezers.app"
bundle=io.beezers.game
xcrun simctl bootstatus "$id" -b
cleanup() {
  xcrun simctl io "$id" screenshot "$out/iphone.png" || true
  xcrun simctl terminate "$id" "$bundle" || true
  xcrun simctl shutdown "$id" || true
}
trap cleanup EXIT
xcrun simctl install "$id" "$app"
xcrun simctl launch "$id" "$bundle" --smoke
file="$(xcrun simctl get_app_container "$id" "$bundle" data)/Documents/probe.txt"
for attempt in {1..95}; do
  if test -f "$file"; then
    if grep -q '^ARENA_READY$' "$file"; then echo "iPhone entered Quick Play"; exit 0; fi
    if (( attempt % 10 == 0 )); then head -c 480 "$file"; echo; fi
  fi
  sleep 1
done
xcrun simctl spawn "$id" log show --last 2m --style compact --predicate 'process == "Beezers"' | tail -75 || true
echo "No game HUD detected" >&2
exit 1
