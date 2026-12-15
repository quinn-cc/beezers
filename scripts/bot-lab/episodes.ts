import { Match } from '../../src/server/match.js'
import { loadCatalog } from '../../src/server/catalog.js'
import { MODES, type Catalog, type Mode } from '../../src/shared/content.js'
import { randomSeed, TAU, wrap } from '../../src/shared/geometry.js'
import { lineupRules } from '../../src/shared/layout.js'
import { initialMotion } from '../../src/shared/motion.js'
import { HZ, modeInfo } from '../../src/shared/types.js'

export const { catalog } = loadCatalog()
const course = catalog.maps[catalog.defaults.map]
export const maps = Object.keys(catalog.maps).sort()
export const heldOut = 'scarwall'
const trainingMaps = maps.filter((m) => m !== heldOut)
const school: Catalog = {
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
const powers = Object.values(catalog.flags).filter((f) => !f.sticky)

// An invertible 32-bit permutation gives adjacent episode IDs unrelated
// starting conditions. Assign disjoint episode intervals to each data split.
export function seedFor(id: number) {
  let x = Math.imul(id ^ 0x352c1549, 0x9e3779b1)
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b)
  return (x ^ (x >>> 13)) >>> 0
}
export function duel(seed: number) {
  const rnd = randomSeed(seed)
  const teams = school.defaults.teams.slice(0, 2)
  const g = new Match(
    school,
    {
      ...school.defaults,
      map: 'school',
      mode: 'skirmish',
      teams,
      fill: 2,
      flags: 'boosts',
      difficulty: 'ace',
      goal: 1,
      jump: rnd() > 0.09,
    },
    seed,
  )
  g.fill()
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
    if (rnd() < 0.56) g.flags.equip(p, powers[Math.floor(rnd() * powers.length)])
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

export function courseMatch(map: string, mode: Mode, seed: number, size = 8, twoTeams = false) {
  const teams = lineupRules(catalog, catalog.maps[map])
  if (twoTeams) {
    teams.teams = teams.teams.slice(0, 2)
    teams.teamDesigns = teams.teamDesigns?.slice(0, 2)
  }
  const g = new Match(
    catalog,
    { ...catalog.defaults, ...teams, map, mode, fill: size, difficulty: 'ace', goal: modeInfo[mode].goal },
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
export function run(g: Match, seconds: number) {
  for (let i = 0; i < seconds * HZ && g.frame.stage === 'play'; i++) {
    g.advance()
    g.drainEvents()
  }
  return g.frame.tick
}
