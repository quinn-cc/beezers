import { Match } from '../../src/server/match.js'
import { loadCatalog } from '../../src/server/catalog.js'
import { blockSchema, MODES, type Catalog, type Mode, type Rules } from '../../src/shared/content.js'
import { angleTo, randomSeed, TAU, wrap } from '../../src/shared/geometry.js'
import { lineupRules } from '../../src/shared/layout.js'
import { initialMotion } from '../../src/shared/motion.js'
import { HZ, modeInfo } from '../../src/shared/types.js'

export const { catalog } = loadCatalog()
const course = catalog.maps[catalog.defaults.map]
export const maps = Object.keys(catalog.maps).sort()
export const heldOut = 'scarwall'
const trainingMaps = maps.filter((m) => m !== heldOut)
export const school: Catalog = {
  ...catalog,
  maps: {
    school: {
      ...course,
      id: 'school',
      size: [480, 480],
      bases: [
        [0, 180],
        [0, -180],
      ],
      blocks: [],
      gates: [],
      pads: [],
      pickups: [],
      wetlands: [],
      beacons: [],
      basePlatforms: undefined,
    },
  },
}
// Compact courses make banking and avoiding returns common enough for
// training. These sit outside the playable catalog and held-out maps.
const alleys: Catalog[] = [16, 23, 32, 42, 21, 28].map((half, i) => {
  const panel = (x: number, z: number, w: number, d: number, yaw = 0) =>
    blockSchema.parse({ at: [x, z], size: [w, d], height: 12, yaw })
  const tilt = i === 4 ? 7 : 0
  const blocks = [panel(-half, 0, 2, 126, tilt), panel(half, 0, 2, 126, -tilt)]
  if (i !== 3) blocks.push(panel(0, 0, half * 0.6, 3))
  return {
    ...school,
    maps: {
      school: {
        ...school.maps.school,
        blocks,
        size: [150, 164],
        bases: [
          [0, 56],
          [0, -56],
        ],
        gates:
          i === 5
            ? [
                [
                  { at: [-18, -28], yaw: 90 },
                  { at: [15, 23], yaw: 180 },
                ],
              ]
            : [],
      },
    },
  }
})
export const approaches = ['direct', 'behind', 'corner', 'gate', 'crossing', 'own'] as const
type Approach = (typeof approaches)[number]
const trainingWalls = [
  blockSchema.parse({ at: [0, 34], size: [115, 2], height: 12 }),
  blockSchema.parse({ at: [29, 0], size: [2, 94], height: 12 }),
]
const returns: Catalog = {
  ...school,
  maps: {
    school: {
      ...school.maps.school,
      blocks: trainingWalls,
      gates: [
        [
          { at: [56, -6], yaw: 0, height: 12 },
          { at: [0, -30], yaw: 0, height: 12 },
        ],
      ],
    },
  },
}

const openFloor: Catalog = { ...returns, maps: { school: { ...returns.maps.school, gates: [] } } }

// A short defensive problem embedded in a real game. Initial positions
// are synthetic. The host then advances a normal flight with no intervention.
// Both pilots are reloading. Only the driver may move. A high or expiring
// shot provides a matched negative example with the same apparent bearing.
export function crossing(seed: number, kind: Approach, miss: 'high' | 'short' | false = false) {
  const rnd = randomSeed(seed)
  const teams = returns.defaults.teams.slice(0, 2)
  const g = new Match(
    kind === 'gate' ? returns : openFloor,
    {
      ...returns.defaults,
      map: 'school',
      teams,
      fill: 0,
      mode: 'skirmish',
      goal: 1,
      difficulty: 'ace',
      jump: true,
      ricochet: true,
    },
    seed,
  )
  const model = Object.keys(returns.models)[0]
  const b = g.add('partner', 'Partner', teams[1], model)
  // Style and hesitation use the normal callsign seed. Keep it identical
  // for matched trials, and vary the style over the whole drill set.
  const a = g.addBot('driver', 'Driver' + seed.toString(36), teams[0])
  const near = { x: 0, y: 0, z: 0 },
    far = { x: (rnd() < 0.5 ? -1 : 1) * (7 + rnd() * 5), y: 0, z: -47 - rnd() * 14 }
  Object.assign(a, initialMotion(near, angleTo(near, far) + (rnd() - 0.5) * 0.42))
  Object.assign(b, initialMotion(far, angleTo(far, near)))
  a.protected = b.protected = 0
  g.frame.stage = 'play'
  g.frame.remaining = 5
  const owner = kind === 'own' ? a : b
  g.combat.fire(owner)
  const q = g.frame.shots[0]
  const offset = (rnd() - 0.5) * 4.8
  const range = 8 + rnd() * 16
  switch (kind) {
    case 'direct':
      Object.assign(q, { x: offset, z: -34 - range, yaw: Math.PI })
      break
    case 'behind':
    case 'own':
      Object.assign(q, { x: offset, z: range, yaw: Math.PI })
      break
    case 'corner': {
      const start = { x: range * 0.72, z: range }
      Object.assign(q, start, { yaw: angleTo(start, { x: 55.82 + offset, z: 65.82 }) })
      break
    }
    case 'crossing':
      Object.assign(q, { x: range, z: offset, yaw: Math.PI / 2 })
      break
    case 'gate':
      Object.assign(q, { x: 56 + offset, z: range, yaw: 0 })
      break
  }
  q.speed = 80 + rnd() * 43
  if (miss === 'high') q.y = 7
  if (miss === 'short') q.life = 0.18
  for (const p of [a, b]) {
    p.slots.fill(2)
    p.cooldown = 2
  }
  g.drainEvents()
  return { g, a }
}

const powers = Object.values(catalog.flags).filter((f) => !f.sticky)

// An invertible 32-bit permutation gives adjacent episode IDs unrelated
// starting conditions. Assign disjoint episode intervals to each data split.
export function seedFor(id: number) {
  let x = Math.imul(id ^ 0x352c1549, 0x9e3779b1)
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b)
  return (x ^ (x >>> 13)) >>> 0
}
export function duel(
  seed: number,
  banking = false,
  difficulty: Rules['difficulty'] = 'ace',
  loadout?: readonly string[],
) {
  const rnd = randomSeed(seed)
  const stage = banking ? alleys[Math.floor(rnd() * alleys.length)] : school
  const teams = school.defaults.teams.slice(0, 2)
  const g = new Match(
    stage,
    {
      ...school.defaults,
      map: 'school',
      mode: 'skirmish',
      teams,
      fill: 2,
      flags: 'boosts',
      difficulty,
      goal: 1,
      jump: rnd() > 0.09,
    },
    seed,
  )
  g.fill()
  if (banking) {
    const [a, b] = g.frame.pilots
    const left = () => (rnd() - 0.5) * 11
    const side = rnd() < 0.5 ? 1 : -1
    const foot = (sign: number) => ({ x: left(), y: 0, z: sign * (14 + rnd() * 35) })
    const start = foot(side),
      end = foot(-side)
    for (const [pilot, from, to] of [
      [a, start, end],
      [b, end, start],
    ] as const) {
      const bearing = angleTo(from, to) + (rnd() - 0.5) * 1.1
      Object.assign(pilot, initialMotion(from, wrap(bearing)))
      pilot.protected = 0
      if (rnd() < 0.18) g.flags.equip(pilot, powers[Math.floor(rnd() * powers.length)])
    }
    // Start some duels with one bank already in flight. Use the normal
    // launch and collision code for both misses and accurate returns.
    if (rnd() < 0.62) {
      const i = rnd() < 0.5 ? 0 : 1,
        side = rnd() < 0.5 ? 0 : 1
      const p = g.frame.pilots[i],
        target = g.frame.pilots[1 - i]
      const wall = g.map.blocks[side].at[0]
      p.yaw =
        angleTo(p, { x: 2 * (wall - Math.sign(wall) * 1.09) - target.x, z: target.z }) + (rnd() - 0.5) * 0.095
      g.combat.fire(p)
    }
    g.frame.stage = 'play'
    g.frame.remaining = 10
    g.drainEvents()
    return g
  }
  const a = rnd() * TAU
  const radius = 5.8 + Math.pow(rnd(), 1.5) * 83
  const off = rnd() < 0.34 ? 0.035 : rnd() < 0.68 ? 0.26 : 0.74
  const limit = rnd() < 0.16 ? 1.73 : off
  for (const [i, p] of g.frame.pilots.entries()) {
    const theta = a + i * Math.PI
    const heading = wrap(theta + (2 * rnd() - 1) * (i === 0 ? off : limit))
    const foot = { x: -radius * Math.sin(theta), y: 0, z: radius * Math.cos(theta) }
    Object.assign(p, initialMotion(foot, heading))
    p.protected = 0
    if (loadout) {
      if (loadout[i] !== 'none') g.flags.equip(p, catalog.flags[loadout[i]])
    } else if (rnd() < 0.56) g.flags.equip(p, powers[Math.floor(rnd() * powers.length)])
    // Start some examples partway through a legal arc. Only the scenario
    // builder sets these initial conditions. Neither controller sees them.
    const m = catalog.flags[p.flag]?.motion
    if (rnd() < 0.21 && (g.rules.jump || m?.lift) && m?.lift !== 0) {
      const jump = school.physics.jump * (m?.lift ?? 1)
      const gravity = g.map.gravity * (m?.gravity ?? 1)
      const t = (rnd() * 2 * jump) / gravity
      p.grounded = false
      p.y = jump * t - 0.5 * gravity * t * t
      p.vy = jump - t * gravity
      const speed = school.physics.speed * (m?.speed ?? 1) * (1.5 * rnd() - 0.5)
      p.vx = Math.sin(heading) * speed
      p.vz = -Math.cos(heading) * speed
    }
  }
  g.frame.stage = 'play'
  g.frame.remaining = 10
  g.drainEvents()
  return g
}

export function courseMatch(
  map: string,
  mode: Mode,
  seed: number,
  size = 8,
  twoTeams = false,
  difficulty: Rules['difficulty'] = 'ace',
) {
  const teams = lineupRules(catalog, catalog.maps[map])
  if (twoTeams) {
    teams.teams = teams.teams.slice(0, 2)
    teams.teamDesigns = teams.teamDesigns?.slice(0, 2)
  }
  const g = new Match(
    catalog,
    { ...catalog.defaults, ...teams, map, mode, fill: size, difficulty, goal: modeInfo[mode].goal },
    seed,
  )
  g.fill()
  g.frame.stage = 'play'
  g.frame.remaining = g.rules.minutes * 60
  g.drainEvents()
  return g
}
export function demonstration(index: number, id: number) {
  const map = trainingMaps[index % trainingMaps.length]
  const mode = MODES[Math.floor(index / trainingMaps.length) % MODES.length]
  return courseMatch(map, mode, seedFor(id))
}
export function run(g: Match, seconds: number, afterTick?: () => void) {
  for (let i = 0; i < seconds * HZ && g.frame.stage === 'play'; i++) {
    g.advance()
    afterTick?.()
    g.drainEvents()
  }
  return g.frame.tick
}
