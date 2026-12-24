# Apocalypse geometry

`content/maps/apocalypse.json` selects the built-in `apocalypse` surface. It
holds Beezers gameplay and lighting settings. The renderer, radar and physics
share the cached surface in `src/shared/apocalypse.ts`. The indexed geometry
stays out of the multiplayer catalog.

The two citadels have 76 power flag sites, including 12 new pairs on
opposing sides at the same elevation. Both renderers use the same carved
piers, low rubble, lit lancet windows and eclipse. The new detailing lives
in the renderer. The distant spires stand outside the field. Tank movement,
shot bounces, visibility and radar outlines still use the original surface.

The central paths mix brick and worn stone with exposed dirt. The citadels
combine brick walls, metal panels, carved stone, reflective lancets and lit
sconces. Veined marble and metal edge strips distinguish the pyramids.
Surface roughness, normals, occlusion and reflections only affect lighting.
Radar tint changes continuously with the driver's elevation. Both clients
use the same material and height calculations.

## Own Team Geno

Apocalypse enables the built-in `own-team-geno` map plugin in capture
games. Picking up your own team's flag warns opposing drivers. Shots fired
while carrying it use the room's Genocide ammunition, even if you return
or drop the flag before impact. A hostile knockout announces the player
hit once and uses the ordinary Genocide cascade, including spawn protection.
Stealing an enemy flag still gives you an ordinary shot.

## Rebuild or verify

Use the original, locally supplied `apoc.bzw`. Keep it outside the project.
The first command writes `src/shared/maps/apocalypse.json`. The second
compares a fresh conversion with the checked-in data without writing.

```sh
node --import tsx scripts/import-apocalypse.ts /path/to/apoc.bzw
node --import tsx scripts/import-apocalypse.ts /path/to/apoc.bzw --check
BEEZERS_APOCALYPSE_SOURCE=/path/to/apoc.bzw node --import tsx --test tests/apocalypse-import.test.ts
```

Without that environment variable, the tests still verify the stock asset,
transforms, collision masks, polygon winding, bases, and every gate link.
Supplying the path adds a direct comparison of the source vertices, normals,
UVs, corner indices, material names, inside points and solid dimensions.

## Conversion details

The converter handles the constructs in this export. It rejects unknown
directives and stores a source SHA-256 alongside base64-encoded, raw DEFLATE
data. It keeps texture labels and drops external addresses. It never fetches
assets or executes server options.

One source unit equals one game unit. Source `[x,y,z]` becomes `[x,z,-y]`,
preserving winding. All 130 mesh declarations are indexed once. The placement
tree uses 345 objects with 8,116 active faces, including separate fence draw
triangles and collision planes. The unplaced `village` and `pyramids`
definitions stay in the data. The placed `extracts` group supplies the active
primitive pyramids. Billboards extend past the 800-unit playable square.

In the [BZW link convention](https://github.com/BZFlag-Dev/bzflag/blob/2.4/man/bzw.5.in#L715-L724),
forward points along local +X. A Beezers gate therefore uses yaw
`-90° - rotation` modulo 360°. The
[upright gate dimensions](https://github.com/BZFlag-Dev/bzflag/blob/2.4/src/obstacle/Teleporter.cxx#L67-L85)
and [active aperture](https://github.com/BZFlag-Dev/bzflag/blob/2.4/src/obstacle/Teleporter.cxx#L392-L454)
give t4 and t5 an opening half-width of 6.12 and an outer half-width of
7.24. Each of t0 and t1 sends both approaches to its own front. The game
retains its normal vehicle clearance on entry and exit.

## Driving, shots and flags

The server and clients use the same motion solver. On first use,
`src/shared/mesh-collision.ts` builds a bounding volume hierarchy over the
collision triangles from the renderer's triangulation. Tank and shot queries
honor each face's drive-through and shoot-through settings independently.
Shots sweep against triangle interiors, edges and corners. The surface normal
sets the direction of a ricochet.

Tank contact follows the rotated tread footprint. A roof can support part of
a tread while the tank center extends over a ledge. Slopes use the plane under
the center to set ride height, pitch and bank. Solid undersides stop jumps.
One-way steps allow a jump from below, and the pillar drivers reduce the next
launch speed by 5 or 11 units per second. When leaving a level ledge, gravity
starts at the instant the last tread clears it. A full-speed run off the outer
roof toward t4 or t5 reaches the suspended opening without jumping.

Both capture zones are 30 units above the ground. Players can drive beneath
them without touching either flag. Base starts, dropped flags and replacement
pickups use the height of their own floor. Random starts require clear space
for the hull and level support at all four corners.

## Bot routes

The server builds its navigation grid when a bot first needs it. Ground and
roof routes remain separate where they overlap. The roof grid samples the
30-unit decks and bridges at four-unit intervals. Route shortcuts check for
walls, gaps and portal crossings. At either citadel a bot can jump from the
ground to a 13-unit ledge, then to the roof. It turns toward each landing and
chooses its speed from jump velocity, gravity and the height difference.
Dropping off the inner edge toward midfield is a one-way route.

Run `node --import tsx --test tests/apocalypse-physics.test.ts` to check the
collision index against a full triangle scan, drive through the suspended
gates, exercise raised pickups and respawns, and have bots steal and deliver
each flag using ordinary jumps.
