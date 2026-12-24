# Beezers on phones

Android and iPhone run the shared WebGL game inside a native view. Quick Play and flag practice use the packaged simulation worker and assets offline. The public lobby connects to `https://beezers.io` and uses the same authoritative matches and mod checks as desktop. Phones join as guests. Keep account management, forums, groups and support payments on the website.

## Updating

On launch Android checks with Google Play and iPhone looks up the installed bundle in the App Store. **Update now** opens the platform’s install flow. **Later** keeps the current build. A sideloaded debug APK or unsigned archive cannot receive a store update without the corresponding published, signed product. See [update channels and device checks](../docs/UPDATES.md).

## Build and test

From the project root install the root and native lockfiles with `npm ci` and `npm ci --prefix native`, then run `npm run phone:build`. This prepares the on-device client, images, public sound set, integrity hashes and version metadata. Generated material lives under `artifacts/phone/`. Do not edit that directory by hand.

- **Android** uses Java 17, Android platform 36 and the pinned Gradle wrapper. Set `ANDROID_HOME` to the SDK. Run `bash mobile/tools/android.sh` for a debug APK, unsigned release AAB, icons, lint checks and hashes. Install the debug APK on a test device with `adb install -r`. Android 9 or later is required.
- **iPhone** uses Xcode 26 and iOS 17 or later. On macOS, run `bash mobile/tools/ios.sh` to create the arm64 device archive and simulator app. Use the simulator ZIP for a local test. An unsigned archive cannot be installed on a physical phone.
- `mobile/tools/check.py` opens each output and verifies the offline payload, all WAV hashes, licenses and absence of key files. The emulator and simulator launch offline Quick Play, press Spawn, wait for active touch controls and capture the HUD after confirming the match is still connected and rendering. Test touch, audio after interruptions, memory pressure, app suspension, orientation and online play on physical devices before submitting.

After deploying the matching host, the operator can run `npm run test:phone:public` with Playwright Chromium installed. It reads `artifacts/phone/Game`, checks the hashes and serves those files to a touch browser at the app origin. It checks room and mod access for both phone origins, cancels a mod prompt and opens a temporary private match on beezers.io. An ordinary browser joins and observes the phone player's jump and landing. Both clients disconnect on exit. This check uses the real public network. It runs separately from the offline device tests.

The product identifier is `io.beezers.game`. The Android debug package uses an extra `.debug` suffix. Android and iOS package the same game version from `package.json`.

## GitHub Actions

The [Beezers phones workflow](../.github/workflows/mobile.yml) builds and tests Android and iOS together each Sunday at 09:41 UTC. This run is unsigned. Daily desktop builds skip both phone jobs.

On **Actions → Beezers → Run workflow** select **all**, **mobile**, **android** or **ios** to include the desired targets. Version tags run both phones. The mobile jobs upload private `android` and `ios` artifacts plus separate smoke-test diagnostics. They stay off the public desktop download page.

To prepare a signed store artifact, create the protected `mobile-signing` GitHub environment. Restrict it to the trusted main branch, choose required reviewers and store only that environment's signing credentials there. The two signing jobs run only after their respective emulator tests. Do not put secrets into a fork, a build parameter, the source tree or a downloadable package.

| Environment secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Standard Base64 of the Play upload keystore |
| `ANDROID_KEY_ALIAS` | Upload key alias |
| `ANDROID_STORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_PASSWORD` | Upload key password |
| `IOS_DISTRIBUTION_P12_BASE64` | Standard Base64 of the Apple Distribution certificate with its private key |
| `IOS_DISTRIBUTION_PASSWORD` | Export password for the P12 |
| `IOS_PROFILE_BASE64` | Standard Base64 of the App Store distribution provisioning profile for this exact app |
| `IOS_TEAM_ID` | Apple developer team ID |

In **Actions → Beezers phones → Run workflow** select `main`, choose the platform, enable signing and enter a new positive build number below 99,990,000. Keep a separate increasing counter for store builds. Use a higher number than the previous submission. The prepared metadata records both the Android integer and the derived three-part Apple build version. Download `play-bundle` or `app-store-ipa` and verify its checksums. The export step never submits to a store.

## Store readiness

Reserve the bundle identifiers and create the app records in Play Console and App Store Connect. Enroll in Play App Signing with a dedicated upload key. For Apple, issue an Apple Distribution identity and App Store profile. Supply screenshots, content and online interaction ratings, data safety and privacy details, support contact and the [privacy page](https://beezers.io/privacy). Review disclosures about chat, multiplayer traffic and local storage. Start with an internal Play test and TestFlight. No store account, uploaded build or review approval is created by running CI.

See [Android app bundle signing](https://developer.android.com/build/building-cmdline), [Apple distribution](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases) and [runner credentials](https://docs.github.com/en/actions/how-tos/deploy/deploy-to-third-party-platforms/sign-xcode-applications).
