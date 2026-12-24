# BZFlag field notes

**Scope.** This is a study of upstream gameplay and hosting. The playable game in this repository is **Beezers**, an independent design. The tables below describe BZFlag, including mechanics the new game does not implement. The code, maps and graphics are original. The bundled recordings have [separate sound credits](../public/sounds/NOTICE.txt).

I reviewed the [official release page](https://www.bzflag.org/downloads/), checked out the [v2.4.32 source](https://github.com/BZFlag-Dev/bzflag/tree/v2.4.32) separately at commit `f11f05485d7406c78159aac00ace3c58b4b17ec2` and cross-checked the player documentation against the versioned client, server, manuals and shared definitions. The release page dates 2.4.32 to November 15, 2026. The project still has active maintenance. Its [README](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/README) describes an SGI IRIX origin, a multi-platform C++/OpenGL application and an LGPL/MPL license choice. Release behavior, defaults and host decisions are three different things.

## Arena references

[HiX](https://wiki.bzflag.org/Hix) uses vertical separation to give teams a choice of routes. Its [world definition](https://github.com/BZFlag-Dev/bzflag/blob/master/misc/maps/hix.bzw#L68-L71) gives a half-width of 400. The [BZFlag world parser](https://github.com/BZFlag-Dev/bzflag/blob/master/src/bzfs/CustomWorld.cxx#L32-L36) doubles that value for a full width of 800. [Highcross](../content/maps/highcross.json) uses this scale and four elevated bases, with original bridge spans, drive-up approaches, a low circuit and paired portals.

The [Apocalypse map description](https://wiki.bzflag.org/Apocalypse) identifies a two-team capture game with scattered flags. It gives no dimensions or building coordinates. [Ashfall Abbey](../content/maps/ashfall.json) uses an original 560 × 680 layout for two teams, with a choice between elevated galleries and covered approaches. Both worlds use the Beezers power set.

## How a round feels

A callsign identifies a driver to other players. A server chooses the map and rules. A player selects or is assigned a color, spawns, drives, reads the radar, jumps if enabled, fires, grabs and relinquishes flags, and re-enters after being knocked out. Position, direction, timing and information have outsized value because a single ordinary hit is decisive. Limited simultaneous shots mean a miss can leave a driver unable to fire again immediately. The scope for outplaying someone comes from predicting a path, hiding on a roof, baiting a jump, banking a shot and choosing when to trade a power for an objective. [Player guide](https://www.bzflag.org/getting-started/) · [Client manual](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/man/bzflag.6.in)

### Modes and scores

Red, green, blue and purple are conventional teams. Rogues act independently even against other rogues. A separate observer slot permits watching. There are special hunter and rabbit roles. Servers control population and team limits, balance, friendly fire and whether a role is allowed. Personal score generally subtracts losses from wins. A defeat costs a loss, as can destroying an ally. Team scores depend on the mode. [Role definitions](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/include/global.h) · [Score accounting](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzfs/Score.cxx)

| Mode | Objective | Detail that changes play |
| --- | --- | --- |
| Capture the Flag | Carry another color’s flag to your own base. | Contact on the ground scores. The captured side loses a point and its tanks are taken out, then restart at base. The successful team gains a point. Carrying your own color onto another base can concede a capture. Multiple bases and flags per team are possible. |
| Team FFA | Accumulate individual and team wins over losses. | Shooting a tank of the same color can cost points or the driver’s life. Servers can disable harm between teammates. |
| Open FFA | Compete individually. | Colors do not confer alliance. |
| Rabbit Chase | One marked player faces the hunters. | Selection may use a ranking weighted by experience, the previous rabbit’s killer, or randomness. A high score is only one possible selection rule. |

Sources include the [server mode manual](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/man/bzfs.6.in), the [capture handling and team reset](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzfs/bzfs.cxx#L3890-L4039) and the [overview of modes](https://www.bzflag.org/getting-started/).

### Controls and situational awareness

Version 2.4.32 stores a [60° default view](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/defaultBZDB.cxx#L75-L76). Its [projection](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/game/Frustum.cxx#L181-L218) measures that angle horizontally and its [view controls](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/clientCommands.cxx#L574-L618) adjust by a degree down to 15°. In Beezers the camera maintains that horizontal angle through 16∶9. Ultrawide monitors keep the 16∶9 vertical framing and show extra space at both edges. This also applies when using binoculars.

The classic view looks along the tank’s heading. The driver can use mouse displacement or keyboard steering. Stock actions include arrows for movement, left click or Enter for fire, Tab for a jump, right click or I for identification/lock and Space or middle click for a drop. The controls can be rebound. Additional commands cover chat channels, scoreboard, zoom, observation and console history. Radar rotates with the tank, marks walls, shots, flags, vehicles and altitude, and supplies information that the 3D view lacks. A heading scale, directional markers, reload feedback and flag state complement it. This separation is a game mechanic. An effect can remove or distort one channel and leave the other intact. [Controls and HUD](https://www.bzflag.org/getting-started/) · [Radar drawing](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/RadarRenderer.cxx#L586-L729)

The versioned source distinguishes mouse displacement, keyboard steps and discrete actions. With the default mouse settings, a stationary displaced mouse keeps steering. A central band filters small motion, then each axis increases to its maximum at the outer box. Negative drive saturates at half forward speed. The classic radar presets use a quarter, one half and the full configured limit for the distance from the center to the rim. [Input processing](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/playing.cxx#L974-L1141) · [Action assignments](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/ActionBinding.cxx#L93-L162) · [Client preferences](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/defaultBZDB.cxx) · [Panel sizing](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/ControlPanel.cxx)

### Motion, dimensions and timing

These are upstream reference values in game units at the pinned version. Host settings can change the numbers. Values derived here assume level ground, no external forces and no modifiers. The original maps, driving rules and client implementation remain distinct from the [Beezers implementation](ARCHITECTURE.md). [State variable defaults](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/common/global.cxx#L18-L184) · [Local motion](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/LocalPlayer.cxx#L242-L381) · [Speed and yaw inputs](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/LocalPlayer.cxx#L1091-L1168)

| Quantity | Reference | Consequence |
| --- | --- | --- |
| World span | 800 | Crossing in a straight line at baseline speed takes 32 seconds. |
| Vehicle length, width, height | 6, 2.8, 2.05 | Clearance and orientation matter. Gameplay collision can use simplified volumes. |
| Speed and reverse | 25 forward, 12.5 backward | Facing a pursuer while backing away costs speed. |
| Yaw | About 45° per second | A full turn takes about eight seconds. |
| Vertical launch and gravity | 19 upward, 9.8 downward per second squared | Ideal apex near 18.4 units, return in 3.88 seconds. A full-speed leap covers around 97 units. |
| Basic shot | Speed 100, range 350 | Nominal 3.5-second flight and reload. Slot count is a separate choice. |
| Vertical shot inheritance | Off by default | Firing while airborne usually projects along the level at which the shot began. |

On the ground the client derives horizontal motion from input and yaw, with optional acceleration, friction and surface forces. Airborne motion largely preserves horizontal velocity and spin. Landing on a platform restores control. The collision code handles walls, roof edges, penetration and teleporters. Special movement rules can change that control model. [Motion, collision and portal handling](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/LocalPlayer.cxx#L380-L896)

A shot has a lifetime and a behavior strategy. Common paths are split into segments for impacts, reflections and gates. Guidance and expanding waves use specialized updates. Hits depend on spatial and temporal overlap, height, immunity and allegiance. This is why changing only a projectile’s texture or speed would miss interactions between effects. [Strategy dispatch](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/ShotPath.cxx) · [Segment paths](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/SegmentedShotStrategy.cxx) · [Wave behavior](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/ShockWaveStrategy.cxx)

### Which settings belong to the host

The [BZFlag 2.4.32 server variable table](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/common/global.cxx#L14-L182) mixes gameplay, rendering, map geometry, network limits and server safeguards. Beezers separates settings a host can change in a room from definitions that belong to the map, the client or server operations. The [world editor and schema](MODS.md#configure-a-world) expose the following equivalents.

| Upstream reference | Beezers world control |
| --- | --- |
| `_tankSpeed`, `_tankAngVel`, `_momentumLinAcc`, `_momentumAngAcc` | Driving speed, turn rate and both acceleration controls |
| `_gravity`, `_jumpVelocity` | Downward gravity magnitude and jump speed. The editor uses a positive magnitude for gravity. |
| `_reloadTime`, `_shotRange`, `_shotSpeed`, `_shotRadius`, `_shotsKeepVerticalVelocity` | Weapon reload, range, speed, radius and vertical inheritance |
| `_velocityAd`, `_angularAd`, `_tinyFactor`, `_burrowDepth` | Per-flag High Speed, Quick Turn, Tiny and Burrow properties |
| `_wingsJumpCount`, `_wingsJumpVelocity`, `_wingsGravity` | Wings extra jumps, lift and gravity |
| `_gmActivationTime`, `_gmTurnAngle`, `_shockOutRadius` and weapon-specific rate and velocity adjustments | Guided Missile arming and steering, shockwave range, and individual weapon settings |

The upstream `_shieldFlight` controls dropped-flag behavior. Beezers separately exposes the number of hits Shield absorbs. Hosts can change flag availability, charges, lifetime and supported ability fields, including those on flags supplied by a pack. New mechanics can [declare their own settings](MOD-SCRIPTS.md). Each value belongs to one world and the server validates it against the enabled definitions. Tank art cannot change the collision rules. There is no raw server-variable console in the world editor.

### Where a shot actually starts

I traced a press of Fire in the 2.4.32 client. The [local player](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/LocalPlayer.cxx#L1207-L1270) checks readiness and looks for a free slot. [FiringInfo](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/ShotPath.cxx#L29-L49) asks [Player::getMuzzle](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/Player.cxx#L224-L246) for the initial position. The local client constructs a shot path, then sends its player update and shot announcement to the host.

- **At normal size on level ground** the [camera](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/playing.cxx#L5986-L6007) sits above the horizontal center. The shot starts at the same height, **1.57 units above the base**, with zero sideways offset. It is already **4.42 units forward**. That distance comes from 0.72 times a length of 6 plus 0.10 clearance. See the [default dimensions](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/common/global.cxx#L92-L170). This projects onto the center of the sight.
- **At a different size** length scales the forward distance before adding clearance. Height scales the vertical distance. The reference has an additional correction for growing tanks. Changing width alone has no effect on those offsets.
- **In motion** a conventional shot adds forward speed to the vehicle’s velocity. Normally the client clears the vertical component. A level shot from a tank moving straight ahead at 25 therefore travels at 125 in world coordinates. The nominal time remains 3.5 seconds. A Shock Wave instead stays centered on the base position at the instant of firing.
- **Against a wall** the [initial segment test](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/SegmentedShotStrategy.cxx#L409-L469) backs the collision query up along the path. The forward offset need not place the first query on the far side of an obstacle.

Beezers uses its own [shared sightline](../src/shared/vision.ts) and [host simulation](../src/server/combat.ts). The client submits an input. The host checks the gap from the eye through the forward offset for geometry, gates and nearby vehicles. The sightline follows a ramp’s pitch even when the cockpit is banked. Changes of size take effect in a single step. See the [launch tests](../tests/launch.test.ts) and [ramp checks](../tests/driving.test.ts).

### How the reference distinguishes effects

The [guided effect](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/GuidedMissleStrategy.cxx#L34-L50) uses its own animated image with a hot orange tint and flares. It can also leave a smoke trail. The [Super Bullet path](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/SegmentedShotStrategy.cxx#L798-L810) selects a [separate image variant](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/SegmentedShotStrategy.cxx#L53-L80). The [bolt renderer](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/geometry/BoltSceneNode.cxx#L439-L508) also has a layered rendering path. Beezers shades these effects analytically. The ordinary round has a bright center and a soft colored envelope. GM has orange flares and smoke. SB has a longer blue-white double filament and collar.

The [upstream pennant](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/geometry/FlagSceneNode.cxx#L39-L42) provides a reference for scale. The fabric is 1.2 by 0.8 units with the top at 1.6. In this game a small white flag, a foot marker and a radar cross show an available power without giving its type away. Team colors are reserved for objectives on the field.

### Local sound effects

The [sound table](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/sound.cxx#L204-L240) lists event names and reuses a few recordings for multiple situations. The [landing check](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/LocalPlayer.cxx#L800-L813) distinguishes a lift from an ordinary return to the ground. The [incoming lock warning](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/playing.cxx#L3540-L3551) is a sound heard by the target of a guided shot.

Beezers maps [events](../src/client/cues.ts) to [bundled recordings](../src/shared/samples.ts), including four streak clips and an original Dimension Door launch effect. The lock warning needs both a guided projectile in flight and a lock on the viewer. The [reference movement code](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/LocalPlayer.cxx#L724-L815) chooses Phantom on a gate phase change and Burrow as the tank first descends. Beezers uses blueprint cues on those two transitions. The [host setup](HOSTING.md#bundled-sound) explains where the files are read.

## Flag lifecycle

A tank has a single possession slot. The decision to drop a benefit before taking an objective matters. Team flags are tied to a color and a home. The server handles disappearance when a team empties, safety locations, invalid landing points and resets. Super flags may be required in fixed counts or supplied from a filtered random pool. Their identities can be hidden on the ground. A pickup has an identity separate from its type, an owner, a position and sometimes a launch, flight and landing. The server distinguishes absent, arriving, available, carried, falling and leaving states. Ordinary benefits default to a four-possession budget. Sticky flags and Thief are single-use in the reviewed code. A server can limit shots for a particular type. [Flag state](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzfs/FlagInfo.cxx) · [Safe landing](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzfs/DropGeometry.cxx) · [Server drop handler](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzfs/bzfs.cxx#L3745-L3886)

A sticky pickup normally resists manual release. Death, an enabled timer, a qualifying number of wins, or an optional yellow antidote can clear it. Capturing a flag is distinct from a win for that counter. The antidote is a remedy for a driver, separate from the count of super flags. Team identifiers are `R*`, `G*`, `B*` and `P*`. A null value represents an empty slot. [Server options](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/man/bzfs.6.in#L447-L493) · [Client flag state](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/LocalPlayer.cxx#L1660-L1728)

### Scope of the playable build

The [Beezers index](POWERS.md) covers all 28 non-penalty codes in the 2.4.32 registry. They are `A BU CL F G GM IB ID JP L MG MQ N OO PZ QT R SB SE SH SR ST SW T TH US V WG`. The 14 adverse codes in the research table are excluded. The host assigns all 28 available powers at the start of each ordinary stock round. Effects and balancing are independent implementations. For example, Identify reports bearing and range while the actual power stays hidden until collection.

### All 42 stock super flags

The [official index](https://www.bzflag.org/documentation/flags/) and [release registry](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/common/Flag.cxx#L85-L180) agree on 28 beneficial and 14 adverse entries. The release registry supplies the codes below. Plugins can extend this inventory.

#### Beneficial movement and shape

| Code | Name | Effect and edge cases |
| --- | --- | --- |
| A | Agility | A [change in requested speed](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/LocalPlayer.cxx#L1091-L1172) above 0.3 of normal speed triggers a one-second 2.25× burst. The threshold halves when requesting reverse. An active burst cannot restart. [Defaults](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/common/global.cxx#L18-L20) |
| BU | Burrow | Drops the hull below ordinary fire, sacrifices steering and speed underground and exposes it to crushing by other vehicles. |
| V | High Speed | Multiplies the drive speed, including the reduced reverse rate. |
| JP | Jumping | Provides a jump on a server where ordinary tanks cannot jump. Air control remains constrained. |
| N | Narrow | Reduces lateral thickness. Side exposure remains significant and the frontal target becomes very small. |
| OO | Oscillation Overthruster | Traverses obstacles. Ground entry is forward only. Inside, backing up, jumping and firing are restricted. Airborne entry is a special case. |
| PZ | Phantom Zone | Crossing a teleporter toggles a separate interaction state instead of taking the normal trip. Active tanks pass through obstacles. Their shots affect others in that state. Super Bullet and Shock Wave can also reach them. |
| QT | Quick Turn | Increases yaw rate without the linear speed boost. |
| T | Tiny | Shrinks the overall target, which also changes clearance. |
| WG | Wings | Permits control during a jump or fall. The host configures available flaps and gravity. |

Details checked in [Jump and flap logic](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/LocalPlayer.cxx#L1406-L1457), [Overthruster notes](https://www.bzflag.org/documentation/flags/oscillation-overthruster/) and [phase and collision exceptions](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/LocalPlayer.cxx#L1610-L1642). The manual’s statement that active Phantom Zone tanks cannot fire conflicts with the [actual firing gate](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/LocalPlayer.cxx#L1206-L1225) and current player index. The table follows the release code.

#### Information, concealment and utility

| Code | Name | Effect and edge cases |
| --- | --- | --- |
| CL | Cloaking | Removes the world model from ordinary sight. Radar still gives it away. Laser does not hit it. |
| ID | Identify | Reveals the nearest eligible flag’s identity within the identification range. |
| IB | Invisible Bullet | Suppresses the shot on opposing radar. It remains visible in the scene. |
| MQ | Masquerade | The scene can show a friendly disguise. Other channels can contradict it. |
| SE | Seer | Resolves disguise, concealment and otherwise hidden shot information. |
| ST | Stealth | Removes the vehicle from usual radar and denies normal guided locks. The physical model and shots can still be seen. |
| US | Useless | Occupies the slot without granting a mechanical bonus. |

See [Cloaking](https://www.bzflag.org/documentation/flags/cloaking/), [target selection](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/playing.cxx#L4238-L4468) and [radar treatment](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/RadarRenderer.cxx#L614-L683).

#### Shot behavior, contact and survival

| Code | Name | Effect and edge cases |
| --- | --- | --- |
| G | Genocide | A qualifying defeat can take out the victim’s team. A lone rogue does not constitute an allied team. |
| GM | Guided Missile | Can receive or change a lock during flight, with bounded turning and a brief delay before contact counts. |
| L | Laser | Reaches distant targets almost immediately, then leaves a longer recovery. |
| MG | Machine Gun | Trades most travel distance for extremely frequent shots. |
| F | Rapid Fire | Less extreme short-range trade with faster shots and a reduced recovery interval. |
| R | Ricochet | Reflects shots from surfaces. The owner can be hit on the return path. |
| SH | Shield | An eligible shot costs the carried flag in place of the tank. The dropped shield has an unusually long arc. |
| SW | Shock Wave | Emits an expanding region centered at the firing position. Intervening buildings offer no ordinary cover. |
| SR | Steamroller | Very close vehicle contact becomes lethal to other vulnerable tanks. |
| SB | Super Bullet | Passes through obstacles and reaches phased targets. |
| TH | Thief | A small, speedy driver trades ordinary damage for stealing the target’s possession, including a team or sticky flag. Changing possession imposes a recovery. |

### Flight and presentation

The [shot dispatcher](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/ShotPath.cxx#L68-L91) and [segment strategies](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/SegmentedShotStrategy.cxx#L635-L929) distinguish how a shot travels from how it is drawn. Ordinary rapid, automatic and reflecting shots use a bolt. The penetrating variant uses separate artwork. The [guided variant](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/GuidedMissleStrategy.cxx#L39-L54) adds a warm animated flare. The [radar](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/RadarRenderer.cxx#L655-L671) can omit another player's otherwise visible shot. The expanding sphere uses its own [wave strategy](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/ShockWaveStrategy.cxx).

Thief and Laser draw all line segments in both the scene and the radar. Thief has a cyan edge and dark center. Laser uses the team color. The [reference defaults](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/common/global.cxx#L164-L169) give the short ray 40% of ordinary range. A [flag transfer](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/playing.cxx#L4178-L4192) takes the place of a normal hit. Beezers uses original shaders for these cues. Its server resolves each ray immediately, handles contact and bounce limits, and sends endpoints for short-lived visual segments. The [blueprint API](BLUEPRINTS.md#composing-data-in-typescript) keeps collision behavior, appearance and sound independent.

See [Guidance strategy](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/GuidedMissleStrategy.cxx), [Thief interactions](https://www.bzflag.org/documentation/flags/thief/), [hit processing](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/playing.cxx#L3901-L4044) and the [manual’s flag entries](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/man/bzflag.6.in#L453-L639).

#### Sticky effects

| Code | Name | Effect |
| --- | --- | --- |
| B | Blindness | Suppresses the main scene while preserving radar. |
| BY | Bouncy | Initiates repeated jumps of varying height. |
| CB | Colorblindness | Obscures team affiliation. |
| FO | Forward Only | Prevents backward drive. |
| JM | Jamming | Degrades radar independently of the world view. |
| LT | Left Turn Only | Blocks right steering. |
| M | Momentum | Introduces inertia when speeding up, slowing and turning. |
| NJ | No Jumping | Removes access to jumping. |
| O | Obesity | Enlarges the vehicle and limits passage through narrow openings. |
| RC | Reverse Controls | Reverses driving inputs. |
| RO | Reverse Only | Disables forward drive. |
| RT | Right Turn Only | Blocks left steering. |
| TR | Trigger Happy | Automatically fires as shot availability permits. |
| WA | Wide Angle | Forces a wider, distorted field of view. |

The registry includes Bouncy even though the pinned client manual’s list omits it. The implementation schedules bounces after landing and varies their height. [Bounce scheduling](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/LocalPlayer.cxx#L877-L887) · [Input constraints](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/LocalPlayer.cxx#L1091-L1165) · [Player index](https://www.bzflag.org/documentation/flags/)

## Maps, logistics and code structure

**Worlds.** A host can generate a world or load a human-authored `.bzw` file. The text grammar includes world settings, options, geometry, materials, environment, zones, links, transforms and reusable groups. Boxes, pyramids, detailed mesh faces and other solids can differ in whether they block motion or shots. Physics drivers alter contact behavior. A teleporter has independently addressable sides. Links can route tanks and shots between them. Spawn, flag and safety zones let the designer control where play starts and where lost objectives recover. A map may also schedule environmental fire. The server parses the description, prepares the world for distribution and clients can cache it by hash. [World file grammar](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/man/bzw.5.in) · [Reader](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzfs/BZWReader.cxx) · [World building](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/WorldBuilder.cxx)

**Host process.** The headless server is `bzfs`, the graphical client is `bzflag` and `bzadmin` offers remote administration. Configuration sets limits on players, observers, team sizes, simultaneous shots, time and points. It can select jump rules, reflections, friendly fire, bases, flag pools, drop conditions, respawn policy and a variety of physical constants. A deployment also needs a policy for idle players, excessive latency, teams left empty, inappropriate messages and moderation. Permissions, bans, polls, recording, replay and server-side extensions are distinct subsystems. [Server manual](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/man/bzfs.6.in) · [Admin manual](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/man/bzadmin.6.in) · [Recording service](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzfs/RecordReplay.cxx)

**Discovery and transport.** A private game can be reached by address. LAN clients can discover servers via broadcast. Public discovery relies on a listing service and an operator’s listing key. Callsign registration and public listing are separate from running the match. The default game port is 5154 for TCP and UDP. The reliable channel carries durable game events. UDP handles frequent updates, where the most recent state is especially valuable. A usable connection needs both paths. On join the protocol negotiates game information, flag capabilities, world data and player state. New clients need existing teams, flags and players before normal live updates make sense. [Protocol definitions](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/include/Protocol.h) · [Public listing](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/README#L314-L325) · [Networking manual](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/man/bzfs.6.in#L594-L624)

**Authority.** The release splits responsibility. The client integrates its own motion, simulates shots, makes local hit decisions and sends reports. The server manages membership, shared flag state, scorekeeping, rule checks and event distribution. Remote players can be advanced by dead reckoning between updates. There is no single shared fixed-step physical simulation of all players on the server in this model. An authoritative redesign can instead treat controls as requests, simulate every driver together, and send back an acknowledged state. This makes simultaneous contact, a contested pickup and a capture near a timeout decisions of one clock. [Local player](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/LocalPlayer.cxx) · [Remote prediction](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/Player.cxx#L1122-L1326) · [Client outcome reports](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/playing.cxx#L3926-L3977) · [Server event consumers](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzfs/bzfs.cxx#L4872-L4956)

**Modding.** Shared constants and the state database expose many parameters. The flag registry gives each flag its abbreviation, quality, lifetime class, shot category and team. The implementation of a single effect can span movement, a shot strategy, rendering, the radar and the server. Server plugins subscribe to events and can implement host-specific rules. A robust data format should separate the effect from its name, distinguish presentation from collision, validate references at startup and expose combinations of well-tested behaviors to content authors. [Developer API](https://www.bzflag.org/documentation/developer/bzfs_api/) · [Example plugins](https://github.com/BZFlag-Dev/bzflag/tree/v2.4.32/plugins) · [Shared library layout](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/README#L266-L313)

## Commands in the reference release

The [website command guide](https://www.bzflag.org/documentation/slash-commands/) is a useful starting point. I checked the [2.4.32 server registrations](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzfs/commands.cxx#L565-L695) and [local command implementations](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/CommandsImplementation.cxx) for names, command-line behavior, permissions and which side acts. The [Beezers API](COMMANDS.md) registers the 84 names in the combined inventory. Host identities, local files, extensions, moderation, settings and recordings follow the browser and room model documented there.

## Operational lifecycle in the upstream release

### Before a player spawns

1. **Discovery and identity.** A public host announces itself to a directory and can withdraw that listing when it shuts down. The listing describes a destination. The match itself runs on the chosen game host. A direct connection can bypass the directory search. The client’s callsign, authentication and the game server’s permission groups answer different questions. [Directory connection](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzfs/ListServerConnection.cxx#L37-L124) · [Group policy](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/man/bzfs.6.in#L1106-L1133)
2. **Compatibility.** The client advertises the flag types it understands. The server compares that set against required types. In the normal success path the client requests the game settings, builds its world reader and asks for the world hash. An incompatible client can fail before a tank appears. [Client negotiation](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/playing.cxx#L2137-L2181) · [Host comparison](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzfs/bzfs.cxx#L4752-L4804)
3. **Map transfer.** The client uses a local world cache. A host can supply an alternate cache URL. A direct transfer uses chunks from the game server and tracks the remaining bytes. The compiled world and a live roster change on different schedules, so a cache hit still leaves the current players, objectives and scores to synchronize. [World loading](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzflag/playing.cxx#L1800-L1993) · [Server world chunks](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzfs/bzfs.cxx#L3050-L3074)
4. **Admission and placement.** The server can enforce a total population cap and limits for particular teams or observers. The spawn policy handles an explicit return to a team base differently from finding a general start. It considers valid floors, nearby players and immediate danger, with a time budget for its search. The reviewed defaults set that budget to 0.01 seconds. [Admission limits](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/man/bzfs.6.in#L300-L319) · [Placement policy](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzfs/SpawnPolicy.cxx#L36-L182) · [Search budget](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/common/global.cxx#L137-L145)

### Decisions for a host operator

| Decision | Upstream behavior | Why it matters |
| --- | --- | --- |
| Casual lobby or scheduled match | Timed games can start with the first connection, end at a specified clock time or await a manual countdown. Personal and team score targets are separate. [Round options](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/man/bzfs.6.in#L505-L523) · [Clock, pause and resume](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzfs/bzfs.cxx#L7070-L7234) | Tournament organizers may want a full roster before the clock runs. |
| Departures in capture play | When a team empties while another player carries its flag, possession can continue. The unattended reset after a drop defaults to 30 seconds in this situation. [Team flag timeout](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/man/bzfs.6.in#L505-L511) | This specific timeout is distinct from a blanket reset for every loose flag. |
| Oversight | The admin client can select event categories. The server supports privileged actions, user reports, polls and bans. Persistence depends on the configured files and services. [Admin events](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/man/bzadmin.6.in#L48-L72) · [Reports](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/man/bzfs.6.in#L426-L446) · [Access control](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzfs/AccessControlList.cxx) | A public game needs someone to handle reports and decide which state outlives the process. |
| Review and replay | The recording subsystem interleaves messages with periodic state records. Those records include variables, teams, flags, players and game time. Replay mode and recording are distinct operations. [Packet recording](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzfs/RecordReplay.cxx#L530-L578) · [State records](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/src/bzfs/RecordReplay.cxx#L1625-L1642) | A viewer entering midway needs enough state to interpret later events. |

These findings describe the reference release. For the new game’s room codes, admission limits, snapshot format and deployment steps, see [Beezers hosting](HOSTING.md) and [the architecture guide](ARCHITECTURE.md).


## What to test in any new arena

- If two players reach a pickup together, only one may become the owner. A disconnected or knocked-out carrier cannot strand an objective.
- A visual disguise, a radar rule, a lock rule and physical contact answer separate questions. Test each from the perspectives of the holder, ally and opponent.
- Gate travel must preserve a useful direction, without an immediate infinite bounce. Test arrival, removal during transit and projectiles meeting a surface within the same step.
- Landing, clearing a roof, dropping a size modifier near a wall, and losing a movement effect in midair all need explicit rules.
- Score limits, timer expiry and simultaneous events require a defined order. A round transition must clear transient effects and avoid stale inputs.
- Author-created maps need checks for valid homes, clearance, navigability, team references and unreachable items. Holding a high tick rate alone does not establish playability.
