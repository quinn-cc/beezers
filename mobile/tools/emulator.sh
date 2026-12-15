#!/usr/bin/env bash
# Ephemeral Linux CI host with the standard Android SDK and KVM.
set -euo pipefail
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/emulator:$ANDROID_HOME/platform-tools:$PATH"
image='system-images;android-35;google_apis;x86_64'
out="$PWD/artifacts/smoke"
mkdir -p "$out"
if ! test -w /dev/kvm; then
  sudo setfacl -m "u:$USER:rw" /dev/kvm
fi
sdkmanager --install "emulator" "platform-tools" "$image" >/dev/null
echo no | avdmanager create avd -f -n Beezers -k "$image" --device pixel_6
adb start-server
emulator -avd Beezers -no-window -no-audio -no-snapshot -no-boot-anim -gpu swiftshader_indirect -cores 3 -memory 3072 -camera-back none -camera-front none >"$out/emulator.log" 2>&1 &
pid=$!
cleanup() {
  adb logcat -d -s BeezersTest:I AndroidRuntime:E chromium:W WebViewFactory:I >"$out/device.log" || true
  tail -45 "$out/device.log"
  adb exec-out screencap -p > "$out/android.png" || true
  adb emu kill || kill "$pid" || true
  tail -12 "$out/emulator.log"
}
trap cleanup EXIT
timeout 180 adb wait-for-device
timeout 180 bash -c 'until adb shell getprop sys.boot_completed | grep -q 1; do sleep 2; done'
adb shell input keyevent 82
adb install artifacts/phones/android/*-debug.apk
# The app and practice game must come up even with the network disabled.
adb shell svc wifi disable
adb shell svc data disable
adb shell am start -W -n io.beezers.game.debug/io.beezers.game.MainActivity --ez smoke true
for attempt in {1..85}; do
  state=$(adb logcat -d -s BeezersTest:I)
  if grep -q ARENA_READY <<< "$state"; then
    echo "Android entered Quick Play"
    exit 0
  fi
  if grep -q BOOT_FAILED <<< "$state"; then break; fi
  sleep 2
done
echo "No game HUD detected" >&2
exit 1
