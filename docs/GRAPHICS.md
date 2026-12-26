# Rendering Beezers in a browser

Open [Graphics comparison](http://127.0.0.1:4173/graphics.html) on the supplied host. Drag the divider, use the two full-frame buttons or select another scene. The gallery is also available as a standalone HTML file. The 23 comparisons use staged camera positions. The cockpit comparison also shows the two different driver heights. The labels indicate an earlier build, an isolated switch, or a comparison of effects. The gallery uses captured frames from the renderer. The live game renders the world on its scheduled draw callbacks.

## Looking through a gate

![A blue driver at the far end of a rippling gate, seen from the near side](images/portal.png)

Each visible gate maps the eye position and orientation to its exit using the same transform as a crossing. The view updates as you lean around the edge, drive closer or watch someone pass on the other side. The [camera scheduler](../src/client/render/gateways.ts) selects up to four views. The browser uses render targets and the Vulkan renderer draws into an atlas. The animated surface remains visible on distant or nested gates to bound the number of draws. [Geometry tests](../tests/gate-views.test.ts) and the [Vulkan image test](../native/gates.ts) check the view transform and whether moving a driver at the destination changes the near gate.

The normal cockpit spans 60 degrees horizontally up to 16:9. Wider screens keep the 16:9 vertical field of view and show more on the sides. See [the optics checks](../tests/optics.test.ts).

## Choosing settings

**Settings → Graphics** shows the WebGL renderer string when the browser exposes it, plus the active lighting path. Some browsers mask the adapter name. Hardware acceleration in the browser and an up-to-date graphics driver make the biggest difference.

### Selecting the GPU on a hybrid Linux laptop

The game requests the [high-performance WebGL adapter](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/getContext). The browser and driver decide which device to give it. On the test laptop Chromium could select Mesa Intel Graphics in that mode even with the RTX 5080 available. The [PRIME launcher](../Play-RTX.mjs) starts a fresh Chromium process with [NVIDIA render offload](https://download.nvidia.com/XFree86/Linux-x86_64/570.169/README/primerenderoffload.html) for that process only. It leaves the rest of the desktop alone. Its dedicated profile has its own saved preferences and session identity.

```sh
node Play-RTX.mjs --check
node Play-RTX.mjs
```

The first command runs a headless WebGL probe and removes its temporary profile. The second opens [the local game](http://127.0.0.1:4173/). If necessary it starts the portable host or a previously built source checkout for the lifetime of that browser. An existing host continues independently. From source `npm run play:rtx` launches the same window. Use **Settings → Graphics** to confirm the adapter in the actual window. `/debug 4` reports the renderer, scene resolution, ray settings, active volumes, GPU elapsed time when available, and corrections during driving. The [timing guide](PACING.md) explains the difference between callbacks, rendered frames, GPU timers and physical display refresh.

### Quality levels

**Settings → Graphics** shows the active device and the selected lighting and anti-aliasing modes. New browser profiles start on Low. Desktop starts in fullscreen with Auto selected. Switch to a window with **Display mode** or **F1** and the next launch keeps that choice. In the browser, changing the display mode applies to the current tab.

The default **Frame cap** is 60 FPS. **Advanced** opens the [frame pacing](PACING.md), anti-aliasing, raymarching, ray tracing and lighting controls. Advanced choices survive preset changes. Features outside the active preset or device capabilities stay disabled until available again.

| Setting | What changes |
| --- | --- |
| Auto | Starts from the GPU capabilities. Sustained load can lower multisampling, lighting and effects. Vulkan measures render work separately from the time spent waiting for the frame cap and display. |
| Low | Compact vehicles, simpler surfaces, contact patches, fixed power and team flags. Skips sun shadow maps, ray tracing, cloth simulation and volumetric fire. Ordinary explosions use up to four fire sprites, six fragments and 14 sparks without a pressure ripple. Shock Wave shots and chain reactions keep their expanding fronts. |
| Medium | Dynamic lights and HDR where supported, smaller shadow maps and fewer sun shaft samples. Automatic anti-aliasing uses FXAA on accelerated devices. Automatic ray tracing stays off. You can still select MSAA or enable tracing on capable hardware. |
| High | Detailed nearby vehicles, two sun shadow maps, texture sets and, on compatible devices, HDR lighting, bloom and volumetric fire. Each additional light and post effect has a cost. |
| Ultra | More detailed lighting, more samples through fire and air, a larger distant shadow map and a wider distance band for detailed vehicles. Requesting Ultra cannot enable missing device capabilities. |

New browser profiles start on **Low**. **Auto** starts on Low for software renderers, limited WebGL devices and older integrated adapters. On other devices, [the browser frame budget](../src/client/render/gpu/browser-budget.ts) watches actual 3D submissions. Sustained slow rendering can switch Auto to Low and reduce the 3D pixel count in steps. Stable frames restore resolution more slowly. A 30 FPS cap, half-rate pacing or a paused tab alone should not trigger that switch.

Menus, text, radar and the other instruments retain display density. The 3D image is scaled separately, including the garage and portal views. A nonblocking fence on slow adapters avoids queuing up frames while input and networking continue. Low also uses cheaper texture filtering and can skip invisible sections of large static scenery batches independently for each camera. Changing quality preserves your driver and room.

To measure this, run `npm run build` and `npm run test:browser:budget`. The benchmark positions four tanks in a local match, waits for the scene to settle and counts frames with WebGL draws. It prints FPS, median and 95th-percentile frame intervals, draw calls, submitted vertices and the 3D render size. Screenshots go to `artifacts/checks/browser-budget/`. It uses Chromium with SwiftShader by default. Set `GPU=1` to exercise hardware acceleration. To compare with a second build, point `WEB_ROOT` at its built web directory. Example runs on Linux using six available logical CPUs follow.

```sh
taskset -c 2-7 npm run test:browser:budget
MAP=apocalypse QUALITY=auto taskset -c 2-7 npm run test:browser:budget
```

SwiftShader uses CPU cores to render. CPU affinity constrains the whole test, including the browser and local simulation. Compare builds under identical conditions. These numbers do not predict a particular hardware GPU’s frame rate.

**Reduce motion** stops wind animation, disables the turbulent view offset, dims the shell and shortens the flight of separated pieces. The authoritative collision and score are unchanged. See [device selection](../src/client/render/gpu/profile.ts), [engine](../src/client/engine.ts) and [render passes](../src/client/render/gpu/pipeline.ts).

### Sound mode

**Graphics → Advanced** and **Audio** both control the same sound mode. **Regular** plays direct positional cues. **Ray-traced** uses the [map geometry](../src/client/propagation.ts) to filter sounds behind obstacles and add delayed reflections from up to two bounces. Both clients calculate those paths independently of the GPU. Menu sounds and global announcements stay direct.

In both modes, crossing a gate into the Phantom Zone muffles and bends the pitch of surrounding sounds. A single stereo effect processes the world mix, including sounds already playing and their reflections. Cockpit signals stay clear. The effect fades out on leaving the zone.

## Where ray tracing runs

The game uses **Three.js and WebGL 2**. The scene is rasterized for primary visibility. A GPU fragment program casts secondary rays against three-dimensional scene triangles to compute nearby reflections and short-range indirect lighting. This is a hybrid renderer. It has no dependency on a native application, hardware ray-tracing API or vendor-specific extension.

The portable [WebGPU feature list](https://www.w3.org/TR/webgpu/#gpufeaturename) does not provide a standard API to request dedicated ray-intersection hardware. [WebGPU availability](https://developer.mozilla.org/en-US/docs/Web/API/WebGPU_API) also depends on a secure context. That matters for plain HTTP LAN matches. Several materials here customize Three.js shader chunks with `onBeforeCompile`. A move to [Three.js WebGPURenderer](https://threejs.org/manual/pages/webgpurenderer) would also require replacing those hooks. This implementation keeps a common shader path across local and network play.

1. The [spatial index](../src/client/render/gpu/bvh.ts) gathers static architecture and a compact version of each vehicle model. It partitions triangles into a bounding volume hierarchy. Each node records where traversal should resume if a ray misses that branch. The packed data lives in a floating-point texture. Nearby instances supply inverse transforms and team paint.
2. [Ray queries](../src/client/render/gpu/rays.ts) run on the GPU. They follow the hierarchy, intersect real triangles and keep the nearest result. This also finds geometry outside the viewport. Traversal has a fixed work limit.
3. [Lighting](../src/client/render/gpu/light-shader.ts) traces up to three specular and two diffuse paths on Ultra. The upper reach is 155 and 72 world units respectively. High uses one of each to 119 and 54 units. Visible hits reuse shaded color while offscreen hits use a sun and material estimate. Surface roughness and depth guide reconstruction of the smaller lighting buffer. Opaque smoke with less than one percent background transmission can skip secondary rays.
4. Major architecture, the ground and up to 18 visible vehicles within 160 units contribute to this geometry query. Cloth, foliage, particles, fine window fittings and individual moving tread links are excluded. An environment probe supplies the sky. The GPU executes shader math and texture lookups. WebGL provides no direct control over dedicated ray-tracing cores.

The [GPU proof](../scripts/graphics/proof.ts) submits known triangles and rays to the same shader and checks the returned distances. This catches sign, transform and skip-address errors independently of subjective image comparisons.

## Continuous skies

Each [map](../content/maps/) selects a panoramic band. The [sky renderer](../src/client/render/sky.ts) uses 8,192 × 768 pixels for a full turn, about 22.8 horizontal samples per degree. The artwork covers the important range around the horizon. A gradient matches the sky and mist at the poles. Low, Auto on a software renderer, the garage light probe and devices below the 8K texture limit use 4,096 × 384. The 8K texture costs roughly 32 MiB including mipmaps in RGBA8, so it belongs to the active scene. A failed 8K decode retries the smaller image. If neither loads, the sun and atmosphere remain visible.

The [reflection probe](../src/client/render/gpu/environment.ts) starts with the procedural sky. That keeps the same lighting shaders available when a panorama arrives. One persistent [image worker](../public/sky-worker.js) decodes WebP and converts it into tightly packed RGBA rows off the render thread. The [sky transfer](../src/client/render/gpu/sky-transfer.ts) submits at most 2 MiB per frame during play. A [WebGL fence](https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext/fenceSync) marks each strip. The [zero-timeout poll](https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext/clientWaitSync) defers further uploads if two are still in flight. It leaves the render clock and input alone. The dome, reflected windows and light probe switch together once the last strip has arrived. Where a worker or an offscreen canvas is unavailable the loader can use [a decoded bitmap](https://developer.mozilla.org/en-US/docs/Web/API/Window/createImageBitmap) or a conventional image.

Each view looks up longitude with `atan`. The coordinates at −π and π represent the same direction. Treating the jump as a texture derivative produced a blurry strip when a GPU pixel pair crossed south. The new shader computes the slope of longitude from the continuous viewing ray and passes it to [textureGrad](https://docs.gl/el3/textureGrad). [Texture wrapping](https://threejs.org/docs/pages/Texture.html) repeats horizontally and clamps vertically. Window reflections, the lighting probe and direct views agree on the heading. The [art notes](ART.md) describe how the source paintings meet around the ring.

The [sky test](../scripts/sky-check.ts) shifts the projection by a pixel to move the same ray across derivative pairs. Across four maps and both resolutions it checks the south meridian flat and banked, the texture wrap, all five panel joins, both poles, resource disposal and failed downloads. A control pass deliberately restores implicit derivatives. On the RTX 5080 the 8K control changed the tested channels by 20–27 levels out of 255 on average. The fixed view changed by at most one level in any tested channel. See [Windward](http://127.0.0.1:4173/graphics.html#ridge), [Frostfall](http://127.0.0.1:4173/graphics.html#frost) and [Red Rock](http://127.0.0.1:4173/graphics.html#dune).

## Surfaces, sun and glass

- [Terrain surfaces](../src/client/render/gpu/surfaces.ts) and [finish maps](../src/client/render/gpu/finishes.ts) combine authored imagery with generated texture detail. Pigment uses sRGB. Normals and packed occlusion, roughness and metalness use linear data. Painted armor, exposed trim, glass, wool, cut stone, oak and foliage react differently to the same sky. A wet map changes the gloss on paving. Emissive effects, the sky and interface use specialized shaders.
- [Windows](../src/client/render/openings.ts) have individual panes, stone arch blocks, inset frames and mullions. The material combines reflection, surface variation and highlights. The window is a facade with no playable interior. [Team flags](../src/client/render/wayfinding.ts) hang from six rings. Folds and the cast silhouette follow the same animation. The cloth uses a pinned deformation field with a woven normal map.
- [Window reflections](../src/client/render/gpu/glass.ts) use a second camera mirrored across the visible facade. An off-axis projection crops it to the window group, and the near plane excludes the back of that wall. The reflected sky and moving vehicles share the main scene, with recursive reflections and shadow updates disabled. High or discrete Auto can render one nearby group within 63 units. Ultra can select two within 87. Distant and off-axis panes fall back to the sky probe. This path works independently of triangle tracing.
- [Sconces](../src/client/render/gpu/sconces.ts) put their pairs of point lights into a [spatial grid](../src/client/render/gpu/light-grid.ts). Each shaded surface reads its local light list. This avoids switching the visible lamps off as the camera crosses a distance threshold. Stock maps have 384 light sources in total, with up to four pairs in one grid cell. Custom maps allow up to twelve pairs per cell. Low keeps emissive glass. [Dynamic lighting](../src/client/render/gpu/lamps.ts) separately ranks projectiles and flashes by energy, range and visibility.
- [Tread links](../src/client/render/gear.ts) use their model’s belt geometry. [The finish atlas](../src/client/render/gpu/enamel.ts) separates textured rubber, dry earth, mud in recesses and worn steel. A single [instanced strip mesh](../src/client/render/gpu/prints.ts) follows both contact points, with a moving limit of 4,096 strips. Track spacing follows distance travelled. The strips conform to ramps, end at ledges, skip hidden opponents and fade over nine seconds. They never modify traction.
- [Two shadow projections](../src/client/render/gpu/cascades.ts) span the same depth through the arena so even a low sun can cast long shadows from distant towers. The local projection follows the camera in whole shadow texels. It crossfades into a fixed arena projection over the outer quarter of its footprint. Both use independent horizontal and vertical scales to preserve detail at shallow sun angles. Low skips the projections and uses [contact shading](../src/client/render/shapes.ts) beneath each tank.
- A [sun visibility atlas](../src/client/render/gpu/solar.ts) covers static geometry, even outside the camera view. The lighting pass integrates occlusion, altitude and moving gaps in clouds along the view ray. The resulting shafts are strongest toward the sun. [Local lights](../src/client/render/gpu/lamps.ts) illuminate nearby surfaces during effects.
- Where available, the scene uses linear 16-bit floating-point color, depth and optional multisampling. The [compositor](../src/client/render/gpu/pipeline.ts) combines the scene with filtered lighting, fire and multiple scales of bloom before exposure, highlight rolloff and display conversion. HDR here describes the internal render target. A conventional display is sufficient.
- The final canvas uses one sample per pixel. The scene geometry, including the terrace in the garage, can be multisampled in an offscreen target. The browser presents a single fullscreen triangle after those samples have been combined. This avoids a redundant edge pass and prevents intermittent transparent frames observed while recording in Chromium on the test GPU. The [edge resolve](../src/client/render/gpu/resolve.ts) supports FXAA and a separate sharpness adjustment. Auto queries [supported sample counts](https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext/getInternalformatParameter) for color and depth, chooses 4× or 2× MSAA where possible and can fall back to FXAA.

## Shallow water and mud

The [wetland sampler](../src/shared/wetlands.ts) evaluates each reach as a rounded strip with a smooth, irregular shoulder. It drives the server and client prediction. The same function bakes water and mud into two spare channels in the terrain texture. Grounded speed falls by up to 10.5% in water and 23.5% in mud. Neither surface adds braking inertia. The rendered waterline rises up the treads by at most 0.225 world units. Collision and driving use a level bed.

The [shared shader](../src/client/render/gpu/river.ts) adds crossing wave slopes at several scales, filters fine detail at grazing angles, tints the visible bed by depth and folds reflections into the existing lighting pass. [GPU Gems on water simulation](https://developer.nvidia.com/gpugems/gpugems/part-i-natural-effects/chapter-1-effective-water-simulation-physical-models) describes the distinction between large geometric waves and fine optical waves. Here broad water depth comes from the terrain, with ripples evaluated per pixel. Both the Vulkan ray query and WebGL tracing paths bend building and tank reflections. Low settings use a cheaper sky response. Foam, moving wakes, spray and thrown soil come from nearby, visible vehicles. The surface is a visual approximation of shallow water with a drive penalty. It does not model buoyancy or fluid flow.

Use `SCENES=ford,river,mud,ripples,viaduct,basin npm run test:graphics` after installing the browser test dependencies. With a current local native build, `npm run test:vulkan:terrain` exercises matching camera poses offscreen. Set `RAYS=0` to cover the baseline Vulkan path.

## Midnight Pass

![A view from the cockpit after leaving the tunnel](images/exit.png)

The [night sky](../src/client/render/gpu/night-sky.ts) places the moon along the directional light vector, with the same horizon reflected in wet stone and glass. The night exposure curve retains detail in cool shadows. Each covered road suppresses the sky probe, directional light, indirect light and haze under its roof. Vehicle lights and weapons can still illuminate the unlit surface. Entry lanterns sit on the outside faces.

![The headlights catch the first turn marker](images/tunnel.png)

[Beam profiles](../src/client/render/gpu/headlights.ts) project nearby wall and hull silhouettes into independent 96-sample depth strips for each lens. Both backends use the same [beam and cutoff equations](../src/client/render/gpu/lamplight.ts). The two lights follow the hull, including its pitch and roll. The driver has priority, followed by the nearest visible tanks, up to six pairs or three on low. The strips approximate horizontal shadows at lens height and cannot reproduce every vertical penumbra. A ramp uses its width at the beam elevation. No GPU ray query is necessary for headlights.

To render the same views on both backends, set `SCENES=moon,mouth,tunnel,turn,bend,lamps,exitLane,roof,pass` for `npm run test:graphics` or use `MAP=midnight` for `npm run test:vulkan:terrain`. The Vulkan check needs built shaders and the native addon. To exercise both terrain maps from the menu, build the game and run `npm run test:terrain`.

## Effects and physical feedback

[Flag portals](../src/client/render/flag-portal.ts) open in three tilted layers. A shared batch of up to 1,536 small crystals glints above and below the rings. Each path follows the flag's flight clock, so a late joiner sees the same part of the effect. Distant portals use fewer crystals. **Reduce motion** stops the rotation and removes the sparkles.

Loose power flags use white cloth. Identify adds a printed code and places the name above each visible flag. When a driver picks up a custom flag in a [modded world](MODS.md), its PNG appears on the driver's HUD and [pennant](../src/client/render/pennant.ts). Low keeps the printed design on four fixed triangles. Higher presets animate the fabric. The artwork keeps its proportions and any transparent pixels show white fabric. Each arena caches one texture per print and releases it on exit. Run `SCENES=flagPortal,flagPrint npm run test:graphics` to capture both effects in WebGL. A native build can capture the same views with `npm run test:vulkan:visuals`.

The [bolt shader](../src/client/render/gpu/bolts.ts) shades a continuous profile inside a projected billboard. It produces a white core, a smooth halo, orange guided flares and a compact Super Bullet with a hot white center. The firing tank’s paint colors the spikes, wake, moving light, wall shimmer and sparks. The spark emitter samples the flight clock, so refresh rate leaves the spacing unchanged. A narrow ring of hot air bends the scene around the shot. The depth test keeps opaque cover in front of this distortion. [Launch position](BZFLAG-RESEARCH.md#where-a-shot-actually-starts) comes from a single server-side sightline shared with the cockpit.

[Rays](../src/client/render/gpu/beams.ts) come from authoritative segments. Each pixel measures the distance from the viewing ray to the closest point on a segment. A soft profile with a depth test keeps both a side view and an end-on view round. Laser has a bright center and the team tint. Thief has a soft white core and cyan glow. A weak cylindrical lens shifts only the world pixels near the visible ray. Scene depth prevents it from bending a foreground wall. Up to four segments can refract the scene at once. The nearest visible bolt heads can use spare slots, with priority given to the largest projected radii. Reduced Motion disables this displacement. In the [blueprints](BLUEPRINTS.md#4-power-flag), changing that profile leaves the hit rule, sound, range, lifetime and target filter independently configurable.

[Shock Wave optics](../src/client/render/gpu/waves.ts) intersect view rays with an expanding sphere. The near and far crossings let the camera look into the shell or out from within it. Scene depth limits the heat column. Two scales of rising noise bend the scene, lights and bloom together. The HUD stays stable. Rendering retains up to six nearby fronts and fades them briefly after the host ends their effect. Low allocates a color and depth pass when a front is present.

On Low, a normal or mushroom explosion scatters six fragments from a shared batch. The renderer skips copying tank geometry, building a skeleton and simulating loose treads. Crushing, incineration and melting keep their distinct effects.

On higher presets, a knockout captures the current model, livery, wheel poses and tread instances. [Wreckage](../src/client/render/wreckage.ts) binds rigid groups to separate joints so the painted body parts fly independently in a single skinned draw. Two instanced strips carry the tread pieces. The [hot metal shader](../src/client/render/gpu/sear.ts) keeps patches of exposed alloy fixed to the bind pose. The paint and char remain visible as the heat fades. Soft halos follow the long axis of each piece, and larger fragments share a light budget with the jets. Steamroller leaves cold debris. Laser and Shock Wave keep their separate defeat effects. A short local simulation rotates them, tests obstacles and settles the pieces. Normal debris can last 3.75 seconds. At most nine wrecks are retained, or four on Low. Debris has no gameplay collision. A [camera clearance check](../src/client/render/debris.ts) uses the full radius of each piece to keep large plates, chips and hot fragments out of the lens. The simulation continues moving them normally. Inside a fireball, the brief flash gives way to a more compressed range of hot colors so the cockpit can see the folds of the flame.

A flag can select a different breakup in its [blueprint](BLUEPRINTS.md). Shock Wave uses [incineration](../src/client/render/incineration.ts). A moving thermal front consumes the visible assembly and sheds ash. Steamroller uses a fracture with dust and detached parts, without a flash, fireball or lingering flame. Laser heats the hull and lets it collapse into a molten pool. Gruesome Killer forms a column of fire and a turbulent crown. The radius on the hit event sets the ground ring, dust and heat distortion. Ordinary knockouts use the blast sequence.

[Machine Gun](http://127.0.0.1:4173/graphics.html#tracerSidePeak) uses ten shot slots and fires 30 tracers per second out to 157.5 m by default. Its short-lived tracer and [flash](../src/client/render/gpu/flares.ts) draw separately. The cockpit looks through the center of the burst. Other players can see its direction and the glow on nearby surfaces. Reduced Motion suppresses the flare.

[Dimension Door](../src/client/render/gpu/doors.ts) shares its launch position, velocity and lifetime with the server through a pair of timed endpoints. The ring has a 0.9 m radius in flight. A depth-tested shader draws two counter-rotating filaments, a cyan rim and a soft halo with a clear center. A moving point light catches nearby surfaces. A filled cyan dot shows the portal on the radar. Beyond radar range the dot stays at the edge in the direction of the portal. See the [opening and in-flight views](http://127.0.0.1:4173/graphics.html#aperture).

The [Wings mechanism](../src/client/render/flight-gear.ts) responds to takeoff and air pumps. It stays deployed through the apex and samples the terrain ahead of the descending tank to settle the tracks before landing. The same animation drives the preview, tank model and booster lights. A parked tank has conventional tracks.

### How a fireball develops

With raymarching enabled on Medium or higher, the renderer integrates the gas in front of each solid surface. A wheel can appear silhouetted against the hot core, turn in the open air and then disappear into smoke. The cloud has depth from any viewing angle.

1. The offline [flow solver](../scripts/pyro/flow.cpp) moves heat and soot as separate fields through a 96³ grid. A limited forward and backward advection step preserves sharp folds. Buoyancy lifts the cloud. Vorticity confinement restores small rolls, and a pressure projection reduces divergence. [NVIDIA’s fluid rendering chapter](https://developer.nvidia.com/gpugems/gpugems3/part-v-physics-simulation/chapter-30-real-time-simulation-and-rendering-3d-fluids) and [Fedkiw, Stam and Jensen on smoke](https://visionsystems.stanford.edu/papers/smoke/) describe the underlying methods.
2. The [baker](../scripts/pyro.ts) quantizes 48 successive fields into a compressed [volume atlas](../public/art/plume.bin) of about 1.9 MiB. The [loader](../src/client/render/gpu/plume.ts) inflates the atlas into a 256 × 256 × 192 two-channel 3D texture of 24 MiB. Each 64³ tile has an empty border. Interpolation between tiles is explicit. Normal play needs no compiler or fluid solver.
3. The [fire shader](../src/client/render/gpu/fire.ts) varies orientation per blast, interpolates time and adds several scales of moving [3D detail](../src/client/render/gpu/soot.ts). This separation of bulk flow and small-scale detail follows [production fire rendering research](https://diglib.eg.org/items/d3635d88-c23e-4a95-abbb-e6be8b3ea92a). A temperature curve shifts emission from red through amber to near-white. This is an artistic approximation to [temperature-based flame shading](https://diglib.eg.org/items/4dd06d2d-2d58-409a-b743-17f3c6478ef1). The separation of emission and absorption is also discussed in [SideFX’s pyro shading guide](https://www.sidefx.com/docs/houdini/pyro/shading.html). Ultra also estimates [blackbody emission](https://www.pbr-book.org/3ed-2018/Light_Sources/Light_Emission) at three visible wavelengths and blends it with the color ramp.
4. A [GPU lighting pass](../src/client/render/gpu/prelight.ts) interpolates two 64³ frames per active volume and computes smooth sunward optical depth and inward glow once per voxel. Each occupied layer uses an 8 × 8 grid of slices. The marcher reconstructs the field with two bilinear samples and preserves its local turbulent light sample. Ultra uses five sunward samples in total, with a further sample into the glowing core. [GPU Gems](https://developer.nvidia.com/gpugems/gpugems3/part-v-physics-simulation/chapter-30-real-time-simulation-and-rendering-3d-fluids) describes the volume-rendering approach.
5. [Distance selection](../src/client/render/gpu/plume-selection.ts) gives preference to nearby, visible and recent plumes. Up to four share the GPU atlas. Volume weight is full within 46 units and falls smoothly to zero at 70. Instanced flames take over through the transition and for any additional explosions. Shadow projection, opacity termination and scene depth limit the work. The High path uses 32–48 steps at up to 71% linear resolution and 1.28 million pixels. Ultra uses 52–84 steps, up to full resolution and 2.54 million pixels.
6. [Embers](../src/client/render/gpu/embers.ts), tumbling pieces, dirt, smoke and small lingering flames have separate lifetimes. Low and the **Raymarched explosions** off setting use the [sprite path](../src/client/render/blast.ts). Vulkan also uses sprites while waiting for its fire atlas. **Reduce motion** independently limits sparks, glare and ray steps. The volume is an animated field and cannot flow around arbitrary map walls. Scene depth still hides it behind those walls.

Short columns near the camera and along a plume’s edge need fewer steps to achieve the same sample spacing. The renderer estimates screen coverage using the camera’s projection and the visible bounds of each volume. A blast containing the camera counts as a full screen. As coverage increases, both renderers reduce the step count and draw into a smaller viewport inside the same texture. They also cap the projected size of smoke and flame sprites so nearby particles cannot repeatedly shade the whole screen. This saves allocation and keeps vehicle geometry, controls and text steady. The bloom and display shaders clamp their samples to the rendered region, including on devices with odd pixel dimensions.

The match prepares the color and shadow variants for skinned debris during entry with the real vertex attributes and a zero-length draw. The carried pennant goes through the same preparation. The scene's final light counts are set before the shadow pass. Three.js can defer shader queries until first use even after compilation. The volume pass and [instanced pickup rings](../src/client/render/gpu/rings.ts) are ready at entry too. This avoids releasing and linking new GPU programs at every pickup or first breakup. Separate compiled thermal and standard paths keep density reads coherent across fragments. The warmup covers mirrors, ash, gas lighting and the volume integral.

To regenerate the atlas, run `npm run pyro` with a C++17 compiler. The default is `g++` with OpenMP on Linux. Set `CXX` to a compiler path, or run `PARALLEL=0 npm run pyro` without OpenMP. Then run `npm test` to check the atlas borders, heat decay and plume density.

## Reproducing the checks

Run `npm ci`, `npm run build` and `npx playwright install chromium`. The examples use a POSIX shell. GPU selection depends on the driver and browser. Verify the reported renderer. Choose the software path without `GPU=1` where needed.

To refresh the [Mod Bank previews](../public/art/mods/), run `GPU=1 npm run test:graphics -- --mod-previews`. This renders the three [staged scenes](../scripts/graphics/mods.ts) as 1440 × 810 WebP files. The Mirage pickup and Tremors landing use the installed game rules. The Tremors still uses Reduce motion to keep the tank visible through the wave.

```sh
GPU=1 LABEL=review WIDTH=1440 QUALITY=ultra SCENES=aperture,portal,doorflight,doorEdge,tracerSidePeak,tracerSight,mushroom52,doorway,pane,rubber,snowtracks,beams,shots,waveSky,waveInside,fire,plume40,smoke,patio,arch9 npm run test:graphics
GPU=1 CLIP_EVERY=1 LABEL=motion WIDTH=1920 QUALITY=ultra SCENES=fire,cockpitBreak,formation,beams npm run test:graphics
GPU=1 TRACE=1 WIDTH=1920 QUALITY=auto,ultra,low SECONDS_IN_MATCH=32 npm run test:load
GPU=1 CAPTURE=1 WIDTH=1440 QUALITY=auto,ultra,low SECONDS_IN_MATCH=14 npm run test:load
GPU=1 RESET=1 ENGINES=chromium npm run test:render
GPU=1 npm run test:skies
GPU=1 PASSES=1 PROFILE_ALL=1 LABEL=close WIDTH=2726 HEIGHT=1533 QUALITY=ultra FRAMES=125 SCENES=stressNear,stressCrowd,stressPile,stressFar npm run test:graphics
GPU=1 BLASTS=1 TRACE=1 HEIGHT=1200 WIDTH=1920 QUALITY=auto,ultra TIMELINE=1 SECONDS_IN_MATCH=42 npm run test:load
GPU=1 npm run comparison
GPU=1 LABEL=movie npm run reel
```

The [scene suite](../scripts/graphics.ts) writes images and timing data to `artifacts/visuals/`. The optional [motion review](../scripts/graphics/take.ts) uses the real renderer with scripted cameras. `CLIP_EVERY=1` writes a numbered JPEG sequence at 60 simulated frames per second under `artifacts/visuals/motion/<scene>/` with the label shown above. Use `CLIP_EVERY=2` for 30 fps. The `cockpitBreak` view remains inside the vehicle as it breaks up. The `formation` camera follows three staggered knockouts and their overlapping debris. These frames are for visual inspection only. The optional `PASSES=1` mode saves GPU timing by pass in `*-gpu.json`. `GPU=default` uses hardware-enabled Chromium without the PRIME override. The [reel](../scripts/reel.ts) captures 17 motion studies and encodes a silent 1080p, 60 fps MP4 with FFmpeg. Only the game renderer creates the frames.

The [load run](../scripts/session-load.ts) uses a driver and 23 server bots in a real match. It reports animation callbacks and actual scene submissions separately. `BLASTS=1` rotates through close, reflected, cockpit and clustered fire. Use `TRACE=1` to log shader links, first-use queries and frame intervals over 25 ms after the countdown. With `CAPTURE=1`, the load test records silent video and uses a ring of six transfer buffers to check that the center pixel has not lost its opacity. This adds work, so measure normal frame times with capture off. The [settings test](../scripts/render-switch.ts) can also run Firefox and WebKit if those Playwright browsers and their platform libraries are installed. The [comparison builder](../scripts/compare.ts) uses FFmpeg with WebP support and writes `artifacts/Beezers-graphics.html`. Rebuild the host to include that page at `/graphics.html`. See [verification](VERIFICATION.md) for results and limits.

To check an installed Chromium build, set `CHROMIUM_BIN` to its executable path. The following example uses Ubuntu's Chromium Snap with a temporary test profile in its writable storage. Both tests use an isolated game server. The first checks actual geometry and volumes in a 24-seat match. The second checks the result of tracing known rays, then records the cost of individual GPU passes if the driver exposes WebGL timers.

```sh
export CHROMIUM_BIN=/snap/bin/chromium
export TMPDIR="$HOME/snap/chromium/common"
GPU=1 VERIFY_GPU=1 TRACE=1 TIMELINE=1 WIDTH=1920 HEIGHT=1200 QUALITY=ultra,auto SECONDS_IN_MATCH=42 BLASTS=1 npm run test:load
GPU=1 UNCAPPED=1 PASSES=1 PROFILE_ALL=1 LABEL=installed WIDTH=2726 HEIGHT=1704 QUALITY=ultra FRAMES=125 SCENES=stressNear,stressSelf,stressPile,stressFar npm run test:graphics
```
