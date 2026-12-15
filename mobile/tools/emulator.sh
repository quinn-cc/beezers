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
export ANDROID_USER_HOME="$HOME/.android"
export ANDROID_AVD_HOME="$ANDROID_USER_HOME/avd"
export ANDROID_EMULATOR_HOME="$ANDROID_USER_HOME"
mkdir -p "$ANDROID_AVD_HOME"
echo no | avdmanager create avd -f -n Beezers -k "$image" --device pixel_6 --path "$ANDROID_AVD_HOME/Beezers.avd"
# Request a small test device. Some system images impose their own larger
# minimum even on a fresh Pixel profile, so record the runner's free space.
avd_config="$ANDROID_AVD_HOME/Beezers.avd/config.ini"
sed -i '/^disk\.dataPartition\.size[[:space:]]*=/d' "$avd_config"
printf '\ndisk.dataPartition.size=2048M\n' >> "$avd_config"
df -h "$ANDROID_AVD_HOME"
avdmanager list avd
emulator -list-avds | grep -Fx Beezers
adb start-server
emulator -avd Beezers -partition-size 2048 -no-window -no-audio -no-snapshot -no-boot-anim -gpu swiftshader -cores 2 -memory 3072 -camera-back none -camera-front none >"$out/emulator.log" 2>&1 &
pid=$!
cleanup() {
  timeout 8 adb logcat -d -s BeezersTest:I AndroidRuntime:E chromium:W WebViewFactory:I >"$out/device.log" || true
  tail -45 "$out/device.log"
  timeout 8 adb exec-out screencap -p > "$out/android.png" || true
  timeout 8 adb emu kill || kill "$pid" || true
  tail -42 "$out/emulator.log"
}
trap cleanup EXIT
for tick in {1..90}; do
  kill -0 "$pid" || { cat "$out/emulator.log"; exit 1; }
  if timeout 2 adb get-state 2>/dev/null | grep -q device; then break; fi
  sleep 1
done
timeout 8 adb wait-for-device
timeout 180 bash -c 'until adb shell getprop sys.boot_completed | grep -q 1; do sleep 2; done'
adb shell input keyevent 82
timeout 90 adb install artifacts/phones/android/*-debug.apk
# The app and practice game must come up even with the network disabled.
adb shell svc wifi disable
adb shell svc data disable
timeout 65 adb shell am start -W -n io.beezers.game.debug/io.beezers.game.MainActivity --ez smoke true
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
