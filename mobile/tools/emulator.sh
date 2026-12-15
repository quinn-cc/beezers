#!/usr/bin/env bash
# Ephemeral Linux CI host with the standard Android SDK and KVM.
set -euo pipefail
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/emulator:$ANDROID_HOME/platform-tools:$PATH"
image='system-images;android-35;google_apis;x86_64'
out="$PWD/artifacts/smoke"
mkdir -p "$out"
# This job runs on a fresh VM, separate from Gradle. A Google APIs image
# can reserve more than 7 GiB even with a smaller requested partition.
# Reclaim only the preinstalled native Android compilers on that disposable
# runner. Never touch a local SDK or a self-hosted build machine.
if [[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
      ${ANDROID_HOME:-} == /usr/local/lib/android/sdk && -d "$ANDROID_HOME/ndk" ]]; then
  du -sh "$ANDROID_HOME/ndk"
  sudo rm -rf -- "$ANDROID_HOME/ndk"
fi
if ! test -w /dev/kvm; then
  sudo setfacl -m "u:$USER:rw" /dev/kvm
fi
echo "Preparing the Android SDK and API 35 image"
timeout -k 10 240 sdkmanager --install "emulator" "platform-tools" "$image" >"$out/sdk.log" 2>&1 || {
  tail -c 800 "$out/sdk.log"
  exit 1
}
export ANDROID_USER_HOME="$HOME/.android"
export ANDROID_AVD_HOME="$ANDROID_USER_HOME/avd"
export ANDROID_EMULATOR_HOME="$ANDROID_USER_HOME"
mkdir -p "$ANDROID_AVD_HOME"
echo no | timeout -k 5 45 avdmanager create avd -f -n Beezers -k "$image" --device pixel_6 --path "$ANDROID_AVD_HOME/Beezers.avd"
# Request a small test device. Some system images impose their own larger
# minimum even on a fresh Pixel profile, so record the runner's free space.
avd_config="$ANDROID_AVD_HOME/Beezers.avd/config.ini"
# Keep the Pixel's logical screen size. This lower density AVD keeps
# software rendering and the system compositor within the runner budget.
sed -i -E '/^(disk\.dataPartition\.size|hw\.lcd\.(width|height|density))[[:space:]]*=/d' "$avd_config"
printf '\ndisk.dataPartition.size=2048M\nhw.lcd.width=540\nhw.lcd.height=1200\nhw.lcd.density=210\n' >> "$avd_config"
df -h "$ANDROID_AVD_HOME"
timeout -k 5 30 avdmanager list avd
timeout -k 5 30 emulator -list-avds | grep -Fx Beezers
timeout -k 5 12 adb start-server
export ANDROID_SERIAL=emulator-5556
echo "Booting the test device"
# The legacy GLES translator in emulator 37.3 loses a color buffer and
# crashes the VM during WebGL startup. Use ANGLE over software rendering
# and keep the guest on GLES. This only affects the disposable test phone.
emulator -avd Beezers -port 5556 -partition-size 2048 -no-window -no-audio \
  -no-snapshot -no-boot-anim -gpu swangle -feature -Vulkan -cores 2 -memory 3072 \
  -camera-back none -camera-front none >"$out/emulator.log" 2>&1 &
pid=$!
cleanup() {
  df -h "$ANDROID_AVD_HOME"
  free -m
  if test -n "${logger_pid:-}"; then
    kill "$logger_pid" || true
    tail -45 "$out/device.log"
  fi
  if ! test -s "$out/android.png"; then
    timeout -k 2 8 adb exec-out screencap -p > "$out/android.png" || true
  fi
  timeout -k 2 8 adb emu kill || kill "$pid" || true
  grep -E "Graphics (Adapter|API Version)|ERROR|Boot completed|[Ff]atal" "$out/emulator.log" | tail -24 || true
}
trap cleanup EXIT
for tick in {1..90}; do
  kill -0 "$pid" || { cat "$out/emulator.log"; exit 1; }
  if timeout 2 adb get-state 2>/dev/null | grep -q device; then break; fi
  sleep 1
done
timeout -k 2 8 adb wait-for-device
timeout -k 5 180 bash -c 'until adb shell getprop sys.boot_completed | grep -q 1; do sleep 2; done'
echo "Installing the verified debug APK"
timeout -k 3 12 adb shell input keyevent 82
# A new Android user sees the system's full-screen tutorial over the HUD.
# Dismiss the tutorial on the disposable CI image before taking screenshots.
if [[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]; then
  timeout -k 3 12 adb shell settings put secure immersive_mode_confirmations confirmed
fi
timeout -k 5 90 adb install artifacts/phones/android/*-debug.apk
# The app and practice game must come up even with the network disabled.
timeout -k 3 12 adb shell svc wifi disable
timeout -k 3 12 adb shell svc data disable
# Stream while the emulator is alive. A disconnected device must not hang
# a later adb logcat call or lose all evidence of what reached the screen.
adb logcat -s BeezersTest:I AndroidRuntime:E chromium:W WebViewFactory:I >"$out/device.log" 2>&1 &
logger_pid=$!
echo "Launching offline Quick Play"
timeout -k 5 65 adb shell am start -W -n io.beezers.game.debug/io.beezers.game.MainActivity --ez smoke true
# Nested software rendering on the hosted VM can take several minutes to
# draw the first WebGL frames. Record slow launches at the old cutoff. A
# loading screen never counts as success, even if the app stays responsive.
started=$SECONDS
deadline=$((started + 420))
while (( SECONDS < deadline )); do
  kill -0 "$pid" && kill -0 "$logger_pid" || { echo "Lost emulator or log stream" >&2; exit 1; }
  if grep -q ARENA_READY "$out/device.log"; then
    timeout -k 3 15 adb exec-out screencap -p > "$out/android.png"
    test -s "$out/android.png"
    echo "Android entered Quick Play in $((SECONDS - started))s"
    exit 0
  fi
  if grep -q BOOT_FAILED "$out/device.log"; then
    echo "WebView reported a failed game startup" >&2
    exit 1
  fi
  if (( SECONDS - started >= 75 )) && [[ ! -e "$out/startup.png" ]]; then
    timeout -k 3 15 adb exec-out screencap -p > "$out/startup.png" || true
  fi
  if (( SECONDS - started >= 255 )) && [[ ! -e "$out/slow-launch.png" ]]; then
    echo "Still waiting for the game HUD after 255s. Capturing the emulator screen."
    timeout -k 3 15 adb exec-out screencap -p > "$out/slow-launch.png" || true
  fi
  sleep 2
done
echo "No game HUD detected after $((SECONDS - started))s" >&2
exit 1
