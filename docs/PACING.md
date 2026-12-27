# Why 60 FPS can still feel uneven

The counter is an average. Two successive frames at 8.3 and 25 ms average about 60 FPS, yet the second camera step is three times the size of the first. On a 239.94 Hz panel a single refresh takes 4.17 ms. A browser can also deliver callbacks at a lower rate than the display supports. The game measures those callbacks and its own scene submissions. Only the display compositor knows which images reached the panel.

## Check the machine you are playing on

Matches start with a **60 FPS** cap. **Settings → Graphics → Frame cap** offers 30, 60, 90, 120, 144, 165 and 240 FPS or Unlimited. Use **Graphics → Advanced → Frame pacing** for Auto, Native or Half rate. The slower of the cap and the selected pacing sets the target. To test a faster display, raise the cap or use `/localset frameCap 0`. Restore the default with `/localset frameCap 60`. Server simulation keeps its own clock.

1. Refresh [the local game](http://127.0.0.1:4173/). In **Settings → Graphics**, check the device name. Start with **Auto** quality and **Auto** pacing. In **Controls**, choose keyboard steering if you want to isolate IJKL from mouse movement.
2. Start a match and type `/debug 3`. Drive in a straight line. Try a turn, an abrupt stop, a flag pickup and a drop. Give each action a few seconds. Use `/debug 4` to include draw time and corrections. `/debug` without a level prints a snapshot in the console.
3. Compare the same stretch with **Native** and **Half rate**. You can change pacing without leaving a match, using `/localset pacing native`, `/localset pacing half` or `/localset pacing auto`. Half rate on a 60 Hz browser requests 30 FPS. It often makes more sense on 120–240 Hz displays.
4. Run `/lagstats` for the room's network measurements. Use `/debug 1` for the ordinary counter or `/debug 0` to hide it. The graph is opt-in per session. A frame-time readout is also available in HUD settings.

![Optional timing display in a private room](images/timing.png)

| Reading | Meaning | Useful next check |
| --- | --- | --- |
| FPS, p95, max | Scene submissions per second, 95th percentile interval and longest interval. Refreshes roughly twice per second. | A low p95 can coexist with a single large hitch. |
| Hz and budget | Estimated stable browser cadence and the time allowed for a draw at the selected divisor. | If a high-refresh panel shows a steady 60 Hz, check the active display mode, browser acceleration, power mode and which display contains the window. |
| Timing graph | Each narrow bar is the longest draw interval in 100 ms. The history spans about five seconds. Amber means a missed slot and red means at least two. Variable cadence has no assumed missed-frame threshold. | Compare bursts of late frames with doors, mirror views, smoke, or a drop in GPU clock. |
| GPU | Median of recent scene timer queries, when the extension is available. A dash means no valid result. | If it approaches the budget, try Auto quality, FXAA, then tracing off. A short spike can escape these sampled queries. |
| Device, scene and volumes | WebGL adapter, internal resolution, tracing path and number of nearby smoke and fire volumes. | If this lists Intel on a hybrid Linux laptop, try the [NVIDIA launcher](GRAPHICS.md#selecting-the-gpu-on-a-hybrid-linux-laptop). A far explosion can show flames and smoke while the volume count stays at zero. |
| Draw peak | Longest main-thread interval covering events and scene submission, including any waits imposed by the driver. | Look for shader compilation or long tasks. This measurement overlaps graphics work and cannot be added to GPU time. |
| Correction | Largest adjustment from reconciling a legacy host pose with local prediction. | On a host that accepts driver positions, ordinary snapshots leave the cockpit alone and this stays at zero. |

A scene can be submitted on time and still be dropped during presentation. For a stubborn case, record a short run in [Chromium’s Performance panel](https://developer.chrome.com/docs/devtools/performance/reference) with the Frames track visible. The [web.dev smoothness guide](https://web.dev/articles/smoothness) explains why a smooth callback trace alone cannot certify smooth presentation.

## What changed

Both renderers use a deadline grid for the cap. A 60 FPS stream on a 144 Hz browser alternates between two and three callbacks per draw. The timing graph accepts either interval as on time. A long pause discards missed deadlines. The desktop limiter also works when the display reports no refresh rate.

- [The frame pacer](../src/client/frame-rate.ts) measures browser animation timestamps in the garage and in play. It checks for repeating intervals and their integer multiples, preserves a known clock through short gaps, and relearns after a genuine change. Auto leaves an irregular clock alone. On a stable high-refresh clock with sustained misses it can space submissions by whole display intervals, keeping a nominal target of roughly 59 FPS or higher. At 240 Hz the possible targets are 240, 120, 80 and 60. A long run of on-time draws allows a gradual recovery. Native requests every callback. Half requests every other callback. Browser delivery follows [requestAnimationFrame](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame).
- [Engine](../src/client/engine.ts) keeps the input, prediction and network paths active on callbacks without a new scene. The renderer also preloads material variants for carried flags, reflected vehicles and disintegrating hulls. The graph's [GPU query](../src/client/render/gpu/timing.ts) has at most one outstanding request. The code checks availability later and discards disjoint results. See [MDN on GPU time queries](https://developer.mozilla.org/en-US/docs/Web/API/EXT_disjoint_timer_query).
- [The sky loader](../src/client/render/sky.ts) keeps its decode worker alive across maps. Closing it after a single image could block the browser while queued graphics work completed. The game [uploads the image in strips](../src/client/render/gpu/sky-transfer.ts) and reuses the same lighting probe. The old sky or a procedural atmosphere remains visible until the entire image is ready.
- [The server](../src/server/match.ts) simulates 60 steps per second and normally sends 20 complete snapshots per second. The browser and Vulkan clients [interpolate the last two local steps](../src/client/prediction.ts) and preserve the stopped pose when an older snapshot arrives. The camera stops each axis independently. A changed flag size affects the physical hull once, while [the eye height blends](../src/client/presentation.ts) over 215 ms where clearance permits.

## Vulkan menus and presentation

The native client measures CPU preparation and GPU execution separately. Auto pacing excludes time spent waiting for the swapchain or display. With available GPU timestamps, it also excludes the frame fence from CPU work. The actual time between frames still includes every wait. [Monitor tests](../tests/monitor.test.ts) cover fractional refresh, blocking presentation, overload and recovery.

The garage and main menu animate continuously. Dialogs hold the underlying image while the interface changes. WebGL redraws for resized windows, new artwork and visible scene changes. Editing volume, controls or HUD settings reuses the existing backdrop. Vulkan keeps the resolved scene across swapchain targets and polls for menu input between draws. The audio meter streams only while the Audio tab is open. On Linux the [GDK offscreen surface callback](https://docs.gtk.org/gdk3/signal.Window.create-surface.html) supplies a Cairo image for the panel so the helper can read its pixels locally. See the [desktop measurements](VERIFICATION.md#desktop-input).

The [desktop menu](../native/src/panel-surface.ts) uses the window's logical size. A 2400 × 1350 drawable gives the lobby a 2400 × 1350 layout at 100% scaling or a 1600 × 900 layout at 150%. Both paint at full resolution up to a 4K pixel budget. The in-match HUD keeps its existing 1600 × 900 layout in this example. SDL sends window fractions. Each desktop panel host resolves them against its current layout, including between a fullscreen change and the next paint. GTK copies only changed rows to shared memory. The graphics driver receives the changed parts of the panel texture.

On Linux, `LOBBY` reports SDL's `displayScale` and the embedded browser's `panelPixelRatio`. The Wayland installer test checks that the browser applies the intended zoom exactly once. [WebKitGTK](https://github.com/WebKit/WebKit/blob/webkitgtk-2.52.6/Source/WebKit/UIProcess/API/gtk/WebKitWebViewBase.cpp#L2312-L2331) reads the scale when creating the page and listens for changes. The [interface helper](../native/interface.cpp) sends a [property notification](https://docs.gtk.org/gobject/method.Object.notify.html) after GTK assigns the view to the offscreen window. This updates the paint resolution before the first document loads. The [desktop UI](../native/src/view.tsx) measures the logical viewport on resize so text and menu layout use the same units under zoom.

On a display where presenting the previous frame took more than 22 ms, a menu change can otherwise sit behind a second slow presentation. The [match view](../native/src/match-view.ts) gives the incoming interface image up to one such presentation interval, capped at 33 ms, to replace stale controls. Driving, aiming and firing use the regular frame loop.

To measure from input to visible pixels, build the game and run `UI_SIZE=2400x1350 MODE=match-tabs SAMPLES=16 npm run test:ui-latency`. Choose `tabs` to measure the same tab switches on the title screen or `escape` to open and close the match menu. The Linux probe uses a private Xvfb server. Set `BIN` to the absolute path of the executable. For comparisons across content revisions, copy both `native/ui-latency.ts` and `native/latency.py` into each checkout, build the matching server there, and run the probe from that directory. The client checks the server’s game rules on startup.

## Measurements from 14 December 2026

Linux with a GeForce RTX 5080 Laptop GPU and ANGLE. The local Wayland display advertised 1920 × 1200 at 239.94 Hz. Headless Chromium delivered roughly 60 callbacks per second in the capped tests. These observations measure the browser and the game. They do not measure physical scanout, input-to-photon latency or the refresh mode in a different tab.

| Match and viewport | Samples | Mean FPS | p95 | p99 | Intervals over 25 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Auto, 2560 × 1440, 35 s | 2,101 | 60.00 | 16.7 ms | 16.8 ms | 0 |
| Ultra, 2560 × 1440, 42 s | 2,519 | 59.95 | 16.8 ms | 16.8 ms | 2 |
| Auto, 1920 × 1080, uncapped | 4,852 | 220.53 | 7.5 ms | 11.0 ms | 0 |
| Ultra, 1920 × 1080, uncapped | 2,737 | 124.38 | 14.2 ms | 25.0 ms | 27 |
| Ultra, 1920 × 1080, forced changes | 1,279 | 58.09 | 16.8 ms | 33.4 ms | 42 |

Each match used one browser driver and 23 host bots. The forced test repeatedly moved the camera between views, assigned powers and created knockouts. It represents a heavy workload. An earlier forced run linked eight extra programs, including variants used for glass and ash. The final forced run linked zero programs during its measured interval. Residual misses on Ultra were concentrated around costly views. A separate 99-sample doorway test at 2726 pixels wide fell from a 22.17 ms median before optimizing the tracing pass to 11.11 ms, with a 14.58 ms p95. These samples vary with the driver, thermal state, opponents and view.

**Explosions up close** · The default hardware-enabled Chromium probe on this laptop chose Intel. [NVIDIA PRIME](https://download.nvidia.com/XFree86/Linux-x86_64/570.169/README/primerenderoffload.html) selected the RTX 5080 Laptop GPU for a separate process. Both GPU tracing and volume integration run through WebGL 2 programs. In a repeatable seven-explosion test at 2726 × 1533, the 95th percentile of the combined timed GPU passes fell from 19.95 to 13.58 ms on Ultra. With one close explosion it fell from 8.85 to 5.46 ms. The [fire pass](GRAPHICS.md#how-a-fireball-develops) reuses lighting within the gas, reserves raymarching for nearby plumes and avoids tracing background detail hidden by dense smoke. These timed passes exclude browser presentation. The [verification notes](VERIFICATION.md) include the end-to-end match test.

**Simulation** · [A repeatable test](../scripts/frame-pacing.ts) runs the shared predictor against compressed authoritative updates. It covers straight driving and combined turning, ten refresh rates from 59.94 to 360 Hz, seven random seeds and three one-way delay scales with jitter. An early 75 Hz case with a 51 ms delay scale continued moving on 23 sampled frames after release. Following the input scheduling change, the 420 cases produced 656,868 moving samples, zero steady-motion stalls and zero residual drift failures. In [a separate browser drive](../scripts/cadence.ts), 640 frames across five pickup types had no ground displacement, remote stops, local speed hitches or new shader variants. The maximum eye movement per frame was 0.110 world units.

**Refresh sensitivity** · The [refresh test](../scripts/refresh.ts) replays recorded uncapped frame intervals as estimated costs. A virtual browser allows one or two unfinished draws before delaying another callback. Measurements begin after 5.8 seconds. In the 239.94 Hz model with the 1080p Auto recording and one outstanding draw, interval standard deviation fell from 2.36 to 0.92 ms at 117.7 FPS. With the 1440p Auto recording and two draws, it fell from 2.30 to 1.07 ms at 121.4 FPS. In a different 1080p two-draw model the transition to half rate increased variation from 1.66 to 1.87 ms over the short run. A fixed manual rate can be useful when loads change abruptly. The model is a sensitivity check. An uncapped interval includes CPU and queue effects, and the model cannot reproduce an actual compositor.

In a 239.94 Hz replay of the 1920 × 1200 explosion test, Auto pacing with room for two unfinished draws settled at 118.7 FPS on Ultra and 119.9 FPS on Auto quality. Each had a simulated 8.4 ms p95. With one outstanding draw the Ultra result fell to 82.8 FPS. Leave pacing on Auto to start, then check the actual browser graph before selecting a fixed rate.

## Reproduce the tests

From the source root with Playwright Chromium installed, run one graphics workload at a time. GPU runs select the local Linux NVIDIA test path. The browser game itself uses the graphics device the browser grants.

```sh
SEEDS=13565,1,23,1337,85,15489,953 npm run test:pacing
GPU=1 npm run test:steering
GPU=1 UP_MS=90 DOWN_MS=140 npm run test:latency
GPU=1 UP_MS=310 DOWN_MS=390 npm run test:latency
GPU=1 npm run test:vulkan:latency
GPU=1 QUALITY=auto WIDTH=1920 npm run test:cadence
GPU=1 QUALITY=ultra DELAY_SKY=1 npm run test:cadence
GPU=1 QUALITY=ultra DELAY_SKY=1 UNCAPPED=1 npm run test:cadence
GPU=1 BLASTS=1 HEIGHT=1200 WIDTH=1920 QUALITY=auto,ultra TRACE=1 SECONDS_IN_MATCH=42 npm run test:load
GPU=1 BLASTS=1 HEIGHT=1200 WIDTH=1920 QUALITY=ultra,auto TRACE=1 TIMELINE=1 UNCAPPED=1 SECONDS_IN_MATCH=31 npm run test:load
GPU=1 QUALITY=auto WIDTH=2560 TRACE=1 SECONDS_IN_MATCH=35 npm run test:load
GPU=1 QUALITY=ultra WIDTH=2560 TRACE=1 SECONDS_IN_MATCH=42 npm run test:load
GPU=1 QUALITY=ultra WIDTH=1920 TRACE=1 TOUR=1 SECONDS_IN_MATCH=22 npm run test:load
GPU=1 QUALITY=auto,ultra WIDTH=1920 TIMELINE=1 UNCAPPED=1 SECONDS_IN_MATCH=22 npm run test:load
GPU=1 QUALITY=auto,ultra WIDTH=2560 TIMELINE=1 UNCAPPED=1 SECONDS_IN_MATCH=33 npm run test:load
npm run test:refresh -- artifacts/visuals/matches/*-uncapped-intervals.json
```

The load script distinguishes display callbacks from completed game draw submissions. Set `PACING=half` to exercise the divider. The `draws` section groups intervals by the number of nearby active volumes on the preceding submission. These groups help isolate trouble spots, although work queued on the GPU can affect later frames too. `TIMELINE=1` saves both callback intervals and the draw timestamps, volume counts, adaptive quality levels, draw submission durations and callback delays. `UNCAPPED=1` is for profiling only. Browser compositing and scanout occur after submission.

Set `VERIFY_GPU=1` on a traced match to require active ray geometry. With `BLASTS=1` it also requires the renderer to draw at least one volume. The `TRACE=1` report includes the prior frame's submission duration, start delay and volume count for intervals above 25 ms. On Chromium it also records [long animation frame timing](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceLongAnimationFrameTiming) when supported. That can locate a delayed callback, a slow script or work between script execution and painting. These measurements are available in the test build only.
