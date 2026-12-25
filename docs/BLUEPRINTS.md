# Blueprint guide

The host reads an entire pack at startup. Five directories contain one JSON object per file and [server.json](../content/server.json) sets the rules. The server gives the validated catalog to the client. The garage, room creator, flag guide, map preview, radar and simulation all use it. The [command registry](../content/commands.json) and [room policy](../content/room-policy.json) control the console and permissions.

For a separate test pack, copy the whole `content` directory and point the server at the copy. From the source root on a POSIX shell run

```sh
cp -R content "$HOME/beezers-pack"
export CONTENT_DIR="$HOME/beezers-pack"
npm run validate
npm run build
npm start
```

Save the examples below in the indicated files within that copy. Run `npm run validate` again, restart the host and refresh the page. Custom packs require no client rebuild when they use the existing schema. The portable game accepts the same `CONTENT_DIR` variable. Keep custom files outside the generated `artifacts/Beezers` directory because packaging replaces that directory.

## Conventions

- Use UTF-8 JSON with double quotes, no comments and no trailing commas. The loader scans each directory for `.json` files directly inside it. Every directory must contain at least one definition.
- Use the blueprint ID as the filename stem. The loader reads `id` as the reference key. IDs begin with a lowercase letter, use lowercase ASCII letters, digits or hyphens, and have at most 32 characters. Each is unique within its directory. `constructor` is reserved.
- Colors use `#RRGGBB`. Time values use seconds. Distances are in world units. Model coordinates use `[x, y, z]`. Maps use `[x, z]` with height on the positive Y axis. At zero heading the front faces negative Z. Author rotations in degrees. A positive map yaw turns a forward vector toward positive X.
- The [editor associations](../.vscode/settings.json) refer to the [JSON schemas](schemas/). The runtime [schema definitions](../src/shared/content.ts) and [catalog checks](../src/server/catalog.ts) also check combinations and references that an editor cannot catch. Unknown fields fail validation. To update the schema files after an engine change run `npm run schemas`.

The following example adds a team, palette, model and map in your copy. It tunes one existing flag without changing the flag roster. Use **Multiplayer → Private server** and choose **Sundial**. Use **Create team** to add **Dusk Owls** and another team, then select the Owls under **Join as**. The map has two bases. Choose **Glider** in the garage. Its opening lane contains the modified **High Speed** flag.

## 1. Palette

Save as `palettes/dusk.json`. The three paint slots are available to every model. The HUD color should read clearly on navy.

```json
{
  "id": "dusk",
  "name": "Dusk",
  "body": "#9851e4",
  "deep": "#552790",
  "light": "#dfb4ff",
  "hud": "#c498ff"
}
```

See the [palette schema](schemas/palettes.json) and [stock palettes](../content/palettes/).

## 2. Team

Save as `teams/owls.json`. The team refers to a palette and an emblem. `order` controls menu sorting. Available symbols are `star`, `bolt`, `moon`, `leaf`, `heart`, `sun`, `wings`, `diamond`, `circle` and `crown`.

```json
{
  "id": "owls",
  "name": "Dusk Owls",
  "palette": "dusk",
  "symbol": "moon",
  "code": "D",
  "order": 4
}
```

A team is available for private rooms as soon as it loads. The optional team code abbreviates the team flag in the HUD, for example `D*`. To use it in Quick Play, include it in `defaults.teams`. The team at index zero gets the first base, and so on. Preferred colors are subject to player balancing. See the [team schema](schemas/teams.json).

The stock host offers four colors drawn from the team files. A room can assign names without changing the pack. For example, these properties of `defaults` give Blue a custom name and keep Red Team as the first side.

```json
{
  "teams": ["kites", "rays"],
  "teamDesigns": [
    { "palette": "coral" },
    { "palette": "cobalt", "name": "Pacific" }
  ]
}
```

Every palette must match its team in the same slot. Color and name must each be unique in a room. `teamDesigns` is optional. When omitted, names come from the team files. The solid color follows the tank, team flag, base and hull markings.

## 3. Model

Save as `models/glider.json`. This is a small example with layered cross sections. The two-digit number is a string so leading zeroes survive.

```json
{
  "id": "glider",
  "name": "Glider",
  "number": "13",
  "summary": "A compact runabout with swept fins and a spinning beacon.",
  "order": 4,
  "parts": [
    {"name":"Belts", "shape":"tracks", "at":[1.09,0.58,0], "size":[0.78,1.16,3.62], "paint":"rubber", "mirror":true},
    {"name":"Deck", "shape":"loft", "at":[0,1,0], "size":[2.6,0.8,3.35], "paint":"body",
     "sections":[[-0.5,0.85,0.90,0,0.1],[0.10,1,1,0,0.1],[0.5,0.91,0.88,0.05,0.14]]},
    {"name":"Cabin", "shape":"round", "mount":"turret", "at":[0,1.78,0], "size":[1.98,1.15,2.08], "paint":"deep", "radius":0.39},
    {"name":"Visor", "shape":"light", "mount":"turret", "at":[0,1.96,-1.04], "size":[1.2,0.25,0.1], "paint":"glow"},
    {"name":"Front", "shape":"drum", "mount":"nose", "at":[0,1.62,-1.46], "size":[0.48,1.06,0.48], "rotate":[90,0,0], "paint":"cream"},
    {"name":"Fin", "shape":"extrude", "at":[1.14,1.58,1.15], "size":[0.9,0.7,0.15], "mirror":true, "paint":"light", "profile":[[-0.5,-0.5],[0.5,0.5],[0.5,-0.5]]},
    {"name":"Beacon", "shape":"round", "at":[0,2.4,0], "size":[0.78,0.14,0.22], "paint":"gold", "spin":{"axis":"y","degreesPerSecond":165}},
    {"name":"Colors", "shape":"mast", "at":[-0.79,1.26,1.33], "size":[0.84,2,0.6], "paint":"body"}
  ]
}
```

Each model accepts 1–100 parts. `at` positions the part, `size` specifies width, height and depth, and `rotate` is an XYZ triplet of degrees. Mount a part to `hull`, `turret` or `nose`. These groups nest, sharing a common rest origin. A part on the nose follows recoil. For paired components use `mirror` to add the opposite side across X. A `detail` part appears on the high-detail mesh and can be skipped for distant players. Give each part a meaningful `name` so it can be found in an exported GLB.

The optional `assembly` ID groups solid parts that travel together during a knockout. For example, use `"assembly": "skirt"` on a side panel and its trim. The builder makes separate left and right groups for mirrored parts with this setting. Parts without an explicit assembly stay with their mount. Wheels and tread sections separate automatically. Particle effects are local and never change the collision surface.

| Part type | Use |
| --- | --- |
| `box`, `round`, `oval`, `drum`, `hoop`, `wing` | General solids. Set `radius` for rounded edges on a rounded box. |
| `loft` | Supply 2–12 rings in `sections`. Each ring lists relative height from −0.5 to +0.5, width fraction, depth fraction, Z offset and corner cut. Order them strictly from bottom to top. See the deck above. |
| `extrude` | Draw a simple polygon using distinct local `[x,y]` points between −0.5 and 0.5. It closes automatically and extends along Z. A small `radius` bevels its edges. |
| `lathe` | Draw `[radius,y]` points in profile order. Radius ranges from 0 to 0.5. Revolve about Y. Use radius zero at an end to close it. Both profile types allow 3–96 points. |
| `tracks`, `eyes`, `mast` | Procedural moving assemblies. Track length must exceed its height. A mast carries cloth with the assigned team emblem. |
| `vent`, `light`, `stripe`, `badge`, `number` | Surface detailing. A stripe projects across a batch on its own mount. Size and place its projection volume over the surface. |

A paint value can be a literal color, a palette slot (`body`, `deep`, `light`), or a standard material (`rubber`, `ink`, `steel`, `gold`, `cream`, `glass`, `lamp`, `glow`). For enamel markings, use `shape` set to `flag-plate`. Set `numbered` to `true` for the two side plates or omit it for the small bumper plate. Use `spin` on a solid to animate around its own center. The sign of `degreesPerSecond` determines direction.

See [Osprey](../content/models/osprey.json), [Bumble](../content/models/bubble.json) and [Comet](../content/models/comet.json) for more examples of sloped hulls, running gear and livery. The [model schema](schemas/models.json) specifies size and rotation limits. `npm run models -- owls` exports the active pack in the Owls livery after the Playwright browser is installed. Exports include Idle and Drive animations. The game uses its procedural model directly. A cosmetic part cannot change contact bounds.

## 4. Power flag

Save as `flags/high-speed.json`. Replace the file only in the test pack. The standard multiplier is 1.5. This version uses 1.2, giving 30 units per second instead of 37.5. Each flag needs a unique one- to three-character uppercase alphanumeric code and at least one effect. `family` groups flags in the guide. `sticky` controls drop behavior and exclusion from Boosts only rooms.

```json
{
  "id": "high-speed",
  "name": "High Speed",
  "code": "V",
  "description": "Drive twenty percent faster in either direction.",
  "family": "drive",
  "color": "#aee8b4",
  "motion": {"speed": 1.2}
}
```

The [flag schema](schemas/flags.json) contains the full ranges and enum values. The optional objects can be combined. Omitted properties keep ordinary behavior.

| Object | Controls |
| --- | --- |
| `motion` | Multipliers for `speed`, `turn`, `accel`, `traction`, `gravity`, `lift`, `dashRate` and `dashPower`. Set `air` for air control, `jumps` for extra jumps and `size` or `width` for the vehicle. `bounce`, `invert`, `lock` and `phaseDash` alter control or traversal. Use `bury` from 0.15 to 1.25 to lower the turret without moving the treads below ground. `height` overrides scaling on the vertical axis. Set `traverse` to `forward` for crossing obstacles while driving ahead or `gate` for a gate-controlled zone. |
| `shot` | Set `kind` to `bolt`, `beam`, `wave` or `pod`. Multipliers include `speed`, `range` and `cooldown`. Other fields include `damage`, `count`, `spread` in degrees, `bounces`, `through` for walls, `pierce` for targets, `seek`, `radius` for area effects, `silent` to hide radar trails, `cloaked` to hide projectiles from the world view and `automatic`. `repeat` keeps firing while the trigger is held. Effects include `slow`, `swap`, `steal`, `drain`, `push`, `jam` and `mark`. `crossZone` can reach zoned targets, `teamCascade` propagates a defeat to teammates and `defeat` selects the breakup effect. |
| `shot.visual` | Choose a bolt `body` of `orb`, `flare` or `filament`. Set its `trail` length and `smoke` independently. Set `sparks` to an integer from 0 to 160 for tinted particles per second. The default is 0. Beams take a `hot`, `soft`, `hollow` or `tracer` core and a duration in `seconds`. Optional `refraction` from 0 to 1 bends the scene around a beam or a travelling bolt’s head. Reduced Motion suppresses the bend and travelling particles. Set `flash` from 0 to 3 to control the size and intensity of the firing light independently of beam width. Every shape accepts a `width` multiplier and `brightness`, including a wave shell and the pulse a pod produces. A `tint` of `team` (HUD), `paint` (hull), `flag` or a hex color is shared by the radar, scene lights, impacts and the corresponding shot or expanding shell. |
| `use` | The Use action defaults to D. Set `kind` to `lock` with a seeking shot, `door` with optional `speedScale`, `inheritVertical` and `through`, or `descend` with `motion.traverse` set to `forward`. Descend ignores only the floor under the tank at the instant of the press. Supply a short `description` such as `"Lock target"` and, for a door in flight, an `activeDescription` such as `"Warp to portal"`. Each can use up to 36 characters. The HUD adds the player's current binding or touch icon. Older definitions keep the standard action labels. |
| `appearance` | A kit can replace a turret or hull, change the chassis silhouette or animate an attachment. `transition` is in seconds. Set `flightOnly` for hardware that deploys on takeoff and retracts before touchdown. |
| `audio` | Assign an existing [sample identifier](../src/shared/samples.ts) to `fire`, `jump`, `bounce`, `impact`, `pickup`, `sink` or `warp`. `cover` selects entry, sustained and exit sounds. `zoneHum` supplies the other phase’s loop. The game plays one fire cue per trigger even if a ray has many visible segments. |
| `practice` | Stage a bot for **Test drive** only. Set its `distance` in world units, `hold` in seconds, and an optional `carry` flag ID. The initial driver heading changes by `turn` degrees. Defaults are 30 units, 8 seconds, no carried power and zero turn. Omit this object to start with ordinary practice bots. |
| `chassis` | Set `shield` hits, `repair` interval or `ram` damage. Use `"returnHit": "flagCarrier"` to reverse a damaging shot when its living shooter carries a power or a team flag at impact. Contact, theft, self-hits and secondary blast chains cannot trigger it. Attach a named response to `onPickup`, `onDash`, `onLand` or `onHit`. A landing event requires a downward speed above eight units per second. Set `ramDefeat` only with positive `ram` damage. |
| `sight` | `radar` can be `off`, `long`, `echo` or `fog`. `cloak` may be `always` or trigger when `still`, `fast` or in the `air`. Further controls include `identify`, `reveal`, `noBlip`, `fov`, `haze` and `colorWash`. `disguise` changes paint and nameplate. `radarDisguise` changes the radar blip. Both can be combined. Shots and scoring keep the original team. |

A duration of zero keeps the flag until it is lost, dropped or spent. The supplied rules disable dash and the client does not bind a dash key. Fields tied to dash events are for custom clients. A shot `cooldown` of 2 doubles reload time. Optional `charges` count trigger activations, so a four-spark volley consumes one. Limiting a power to three charges and 12 seconds means the first limit reached ends the power. Effects can apply to particular kinds only. A beam resolves instantly, so increasing its speed does not give it a visible flight time.

Set `shot.defeat` or `chassis.ramDefeat` to `blast`, `incinerate`, `fracture`, `melt` or `mushroom`. The host sends the selected effect with the defeat event. A normal blast disperses model parts through fire and smoke. Incineration burns through the hull to hot ash. Fracture breaks it into pieces and dust without flames. Laser melts the hull into a glowing pool. Gruesome Killer raises a mushroom cloud. The visuals are independent of damage.

With `use.kind` set to `door`, a portal flies for `physics.shotRange / physics.shotSpeed` seconds. A custom `range` can shorten its lifetime to the time needed to travel that distance. Set its speed with a multiplier (`speedScale`) or a fixed value (`speed`). The stock multiplier of 2.5 gives a stationary launcher 250 m/s for 3.5 seconds. `inheritVertical` adds the launcher’s vertical speed to its horizontal inheritance. The portal continues through buildings, ground and the map edge. Set `through` to true to allow a warp through buildings. The destination must still fit the tank and be clear of other players. A second press consumes the portal even if the warp fails. `radius` sets the visual size in meters and `glow` sets its light intensity. See [Dimension Door](../content/flags/dimension-door.json).

Use `shot.cascadeRadius` for proximity damage. Each lethal hit, including a reflected self-hit, schedules a single range check after 11 host ticks. The blast carries its own center, radius and owner even after the shooter loses the power. The stock radius is 36 meters. A shield can absorb the hit. Every target is checked at most once per chain after entering range. `teamCascade` and `cascadeRadius` are mutually exclusive. A moving bolt can copy the vehicle’s launch velocity vertically with `inheritVertical`.

The guide reads limits from the pack. A flag with three shield hits, two uses and a timer displays all three limits. In the cockpit, the shield shows hits left and the lightning bolt shows uses left. The guide groups flags that have `sticky` set under **Sticky**, independent of their family. It hides empty groups. Search includes the shot kind and effect. Try **beam** to compare both stock rays or **steal** to find the transfer effect.

Use `shot.slots` to set how many shots the tank can have reloading while it holds a power. `shot.interval` sets the minimum time between launches in seconds. Each slot still reloads independently at the world’s reload time multiplied by `shot.cooldown`. Machine Gun defaults to ten slots, 30 launches per second and a range of 157.5 meters. Each slot reloads in about 327 ms at the default world setting.

Shots travel beyond the map boundary until their range runs out. With room ricochets on, they can reflect off solid map objects and the ground inside the arena. Use `shot.reflectionLimit` to set a limit only in those rooms. Set `shot.bounces` to override the room rule entirely. Both fields accept `-1` for unlimited reflections or a positive count. Setting `shot.bounces` to `0` prevents even mirror reflections. Machine Gun and Super Bullet never ricochet. Super Bullet passes through buildings. The movement boundary applies only to tanks. Shots can keep flying above the perimeter walls until their range runs out.

For a moving bolt, `speed` and `range` set the time a shot remains in play. For an instant beam, `range` sets the distance along the whole path, including segments after a bounce or gate. `shot.visual.seconds` controls the image and radar afterglow. The host makes every contact decision on the firing tick.

Waves expand to `radius` over `areaLife` (defaults of 12 units and 0.36 seconds). A pod waits `armingDelay` before it can trigger. It remains for at most `areaLife` and its pulse reaches `radius` (defaults of 0.52 seconds, 9 seconds and 5.5 units). If you shorten the lifetime below the default arming time, provide a shorter arming delay too. The loader checks the effective defaults. `seek` only affects bolts. Only a bolt takes a body, smoke and trail. Only a beam takes core and persistence.

Set `passCloaked` to ignore a concealed target. A non-damaging `steal` effect can opt into `allowFriendlyTransfer`. Its optional `recovery` sets a minimum time before another shot following the transfer. A model's optional `emitter` is a local [x, y, z] coordinate on its nose. A visible beam can join that point to the first segment while the simulation keeps its common sightline.

A normal flag can be dropped and collected by someone else. The previous holder has to leave the pickup radius before collecting it again. A dropped power lasts 11 seconds, including 1.25 seconds before pickup. Sticky powers resist manual drops. Look at the [power index](POWERS.md) and [stock files](../content/flags/) for complete combinations. A new effect outside this vocabulary needs implementation in TypeScript. The host never evaluates JavaScript from a blueprint.

In a private test drive, **Refill** restores your starting power and tries to place the bot again along your current heading. The host tries shorter distances when the lane is blocked. It skips placement when airborne or on a slope, when all bots are out, or when no clear spot remains. The flag still refills. Rooms outside practice ignore these fields. See [Thief](../content/flags/thief.json) for a partner carrying a transferable power.

### Composing data in TypeScript

[The authoring API](../src/shared/blueprints.ts) accepts the same fields as JSON. It merges layers in order, including individual keys inside `shot.visual`, then validates the result. To try this sample in the source project, save it as `compose.ts` at the project root and run `node --import tsx compose.ts`. It prints the complete Thief definition with defaults filled in, leaving the live pack untouched. Change the ID and code to define a separate effect. No server dispatch list needs editing.

```ts
import { defineFlag, type Traits } from './src/shared/blueprints.js'

const transfer: Traits = {
  shot: {
    kind: 'beam', effect: 'steal', damage: 0, range: 0.4, cooldown: 1 / 12,
    recovery: 0.87, allowFriendlyTransfer: true
  }
}
const filament: Traits = {
  shot: { visual: { tint: '#22faff', core: 'soft', refraction: 0.62, width: 1.15, seconds: 0.175 } },
  audio: { fire: 'thief' }
}
const result = defineFlag(
  {
    id: 'thief', name: 'Thief', code: 'TH', family: 'signal', color: '#d7b3ff',
    description: 'Drive a smaller, faster tank. A short cyan ray trades your flag for another tank’s power or team flag.'
  },
  transfer, filament, { motion: { size: 0.5, height: 1, speed: 1.15 } },
  { practice: { turn: 12, distance: 25, hold: 10, carry: 'shield' } }
)
console.log(JSON.stringify(result, null, 2))
```

The authoring helper `defineTeam` takes team metadata and a palette and returns both linked records. Save them in their respective folders. The [composition tests](../tests/blueprints.test.ts) include a match using entirely different flag, team and palette IDs. Generation is an offline step. Multiplayer accepts inputs from clients and uses the host's catalog.

## 5. Map

Save as `maps/sundial.json`. Choose **Sundial** in the room creator. Choose **Create team**, select **Blue** and add the team. Create another team with the **Dusk** color and enter **Dusk Owls** as its name. Select **Dusk Owls** under **Join as**. Turn off **Random spawns**. Drive straight out of either base to collect the modified High Speed flag.

```json
{
  "id": "sundial",
  "name": "Sundial",
  "description": "A small two-team course with a pair of shortcuts.",
  "order": 4,
  "size": [96, 96],
  "gravity": 9.8,
  "style": {
    "biome": "mesa",
    "sky": "#9763cf", "horizon": "#ffe1b9", "mist": "#ffd6aa",
    "cloud": "#fff0dc", "cloudShade": "#ddb9ec", "cliff": "#bc5842",
    "grass": "#d4b878", "tile": "#e7d7bb", "lane": "#bcaeaa",
    "trim": "#644d7c", "paint": "#ffcb39", "sun": "#ffeabc"
  },
  "bases": [[0, 36], [0, -36]],
  "relay": [0, 0],
  "beacons": [[30, 0], [-30, 0]],
  "blocks": [
    {"kind":"hangar", "at":[-16,-9], "size":[10,12], "height":4},
    {"kind":"ramp", "at":[-16,3], "size":[10,12], "height":4},
    {"kind":"hangar", "at":[16,9], "size":[10,12], "height":4},
    {"kind":"ramp", "at":[16,-3], "size":[10,12], "height":4, "yaw":180}
  ],
  "pickups": [
    {"at":[0,24], "pool":["high-speed"], "cooldown":6},
    {"at":[0,-24], "pool":["high-speed"], "cooldown":6},
    {"at":[-27,15]}, {"at":[27,-15]}
  ],
  "pads": [{"at":[10,25], "kind":"lift"}, {"at":[-10,-25], "kind":"lift"}],
  "gates": [[{"at":[30,30], "yaw":0}, {"at":[-30,-30], "yaw":180}]]
}
```

The [map schema](schemas/maps.json) defines a rectangular playable space centered at zero. A 96 by 96 map extends 48 units in each direction. Use 2–6 distinct bases, putting the most useful opposing pair first. `relay` places the shared objective in Relay and Crown Run. Every map also needs at least one beacon. The biome selects scenery from `coast`, `alpine`, `mesa` and `blossom`.

- **Blocks** use `at` for the horizontal center, `size` for width and depth, `floor` for the bottom elevation and `height` for thickness. The high end of a zero-yaw ramp is at negative Z. A bridge can be driven under with enough floor clearance. `reflect` can bounce an incoming bolt and `shootThrough` lets it cross the block. Both leave the driving surface solid.
- **Architecture** is optional under `style`. Use `"viaduct"` to mark high crossing edges and add bronze diagonal braces. Use `"gothic"` for dark stone, rose windows and leaded lancets on taller hangars and towers. Set a block's `finish` to `"slate"` for a steeple course. Stack successively smaller courses to keep the shape solid at every level. See [Highcross](../content/maps/highcross.json) and [Ashfall Abbey](../content/maps/ashfall.json).
- **Pickups** without a pool draw from all eligible powers. A supplied list narrows the set. If the room rules filter out every listed flag the site stays empty. `cooldown` defaults to eight seconds. Set `balancedPickups` to true at the map root to place one of each enabled power before duplicates, subject to compatible sites and available space. Beneficial powers get priority. In this mode the assignment stays the same through cooldown. The server withholds the assignment and pool from the browser. Loose power flags are white and anonymous.
- **Flag placement** uses `"respawnSpread": "world"` on stock maps. Ground powers can appear anywhere with clearance. Raised powers move around anchors on the same level. The host selects a fresh location on round start, reset and replacement, with the previous valid site as a fallback on cramped maps. A pickup with `"fixed": true` stays at its authored position, including imported zone placements. Numeric spreads keep the existing local rules for custom maps. Team objectives still return to their home positions.
- **Wetlands** are optional. Use a one-point `path` for a pond or several points to shape a river or strip of mud. `width` is the full span including the banks. `bank` controls the distance over which the depth and drive resistance increase. `variation` ranges from 0 for a straight edge to 1 for a more irregular shoreline. Where the two materials overlap, water gradually covers the mud. Ramps, bridge decks and airborne vehicles remain unaffected. See [Tidal Basin](../content/maps/estuary.json).
- **Night driving** uses `style.night` for moonlight, a star field and the low-light exposure curve. Set `blackout` on up to 12 raised blocks to occlude ambient light and activate headlights underneath. Their `floor` must leave clearance for a tank. Set an optional `headlights` vector on the vehicle blueprint to define the right lamp in hull coordinates. The renderer mirrors the left one and otherwise finds the first mirrored front light on the hull. A flag can supply a replacement lens position in `appearance.headlights`. The lamps move with the transformation, including when a replacement chassis retracts.
- **Tunnel markers** live in the block's `signs` list. Each specifies `side` as front (+Z), right (+X), back (−Z) or left (−X) before rotation. `offset` is displacement to the right as seen facing the wall. Use `kind` of `entrance` and a clear `width` on a blackout block to mark an approach and add a pair of entrance lanterns. A marked approach begins lighting 14 units before the threshold. With no markers the lights fade on around any edge. Use `left` or `right` on the facing wall for a turn sign. These are visual markers. Set up the corresponding openings and road with the block geometry. See [Midnight Pass](../content/maps/midnight.json).
- **Lighting** belongs inside `style`. Set `sunAzimuth` in degrees from the negative Z direction and `sunElevation` from 10 to 80 degrees above the ground. `sunIntensity` ranges from 0.1 to 12. `atmosphere` sets shaft density from 0 to 3. Optional `wetness` runs from 0 to 1 and controls the reflective film on stone. Each biome supplies a default. Wetness changes the image only.
- **Skies** use `style.panorama`. Its optional `texture` is a local ID with the biome as its default. Provide `public/art/sky/<id>-8k.webp` and `public/art/sky/<id>-4k.webp`. Set `heading` to the direction of the first panel center in degrees from −360 to 360. Set `horizon` from 0.22 to 0.57 for the height of the level sightline measured from the bottom. The `verticalScale` range is 0.7 to 2.3 texture heights per radian. The defaults are 5, 0.322 and 1.37. See [the art guide](ART.md#panoramas) for the projection and input files.
- **Pads** support `lift`, `sprint`, `repair` and `wash`. The default radius is 2.5. **Gates** come in pairs and rotate a crossing tank’s direction and velocity. Keep space open on both sides.
- **Placement** checks cover the boundary, base separation, rotated block corners, clear spawn space, pickup references and gate openings. Manual driving is still useful for testing sightlines, jump routes and team balance.

A wetland example for a map centered at the origin

```json
"wetlands": [
  { "kind": "mud", "width": 14, "path": [[0, 14]] },
  { "kind": "water", "width": 24, "bank": 4, "variation": 0.7,
    "path": [[-46, 5], [-10, 2], [16, -4], [46, 6]] }
]
```

## Server rules and verification

The [server schema](schemas/server.json) requires format version 1, `defaults`, `physics` and `limits`. The [bundled configuration](../content/server.json) is a complete example. Changes to physics affect prediction as well as the host. `speed` is in world units per second and `turn` is in radians per second. A map stores the positive magnitude of gravity. The solver subtracts it from upward velocity. `slots` sets the number of independently recharging shots. `respawn` controls both restart delay and the duration of the camera flight, with a default of two seconds. `randomSpawn` permits spawns across the map. Rogues always look for open ground, including in a test drive. When `manualRestart` is active, press U or right-click to queue a new spawn. `fill` is the target total population including humans. Both `fill` and the number of teams must fit within `capacity`.

Hosts can override gravity, physics and individual flag fields in [world settings](MODS.md#configure-a-world). Burrow uses `motion.burrowSpeed` and `motion.burrowTurn` for underground movement. Agility uses `motion.agilitySpeed` and `motion.agilityDuration` for the initial burst. See [gameplay scripts](MOD-SCRIPTS.md) for mod-specific settings and event handlers.

Use `npm run validate` on a new pack. In the browser, rotate the model in the garage, inspect the map preview, try a power via **Test drive**, then create a private room and check the routes. Run source tests against the supplied pack with `CONTENT_DIR` unset. [The content tests](../tests/content.test.ts) also show how to create an isolated pack programmatically. To maintain the printed power index for the stock pack, run `npm run powers`. See the [command API](COMMANDS.md) for custom commands and `npm run commands:docs` for the registry index.
