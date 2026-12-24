import { angleTo, DEG, distanceTo, dist, support } from '../shared/geometry.js'
import { outline, hullClear } from '../shared/hull.js'
import { basePosition } from '../shared/layout.js'
import { rogue } from '../shared/teams.js'
import { extents } from '../shared/motion.js'
import { alive, at, BASE_RADIUS, FLAG_RADIUS, TANK_RADIUS, type Pilot } from '../shared/types.js'
import type { State } from './state.js'

// Only the server samples a spawn. Stay clear of loose flags and gate
// mouths, leave space to turn and check a few metres of the opening drive.
function openGround(s: State, others: Pilot[], random: () => number) {
  const { map, frame } = s
  const radius = TANK_RADIUS
  const [w, h] = map.size
  const size = extents()
  for (let attempt = 0; attempt < 96; attempt++) {
    const x = (random() - 0.5) * (w - 2 * radius)
    const z = (random() - 0.5) * (h - 2 * radius)
    const point = { x, z, y: 0 }
    point.y = support(map, { ...point, y: Infinity })
    // A platform can extend well past a standard circular base. Leave the
    // whole capture zone clear, including its corners, on every level.
    if (
      map.bases.some((base, i) => {
        const deck = map.basePlatforms?.[i]
        if (!deck) return distanceTo(point, base) < BASE_RADIUS + radius
        return (
          Math.abs(x - base[0]) < deck.size[0] * 0.5 + radius &&
          Math.abs(z - base[1]) < deck.size[1] * 0.5 + radius
        )
      })
    )
      continue
    if (map.gates.some((pair) => pair.some((g) => distanceTo(point, g.at) < (g.halfWidth ?? 4) + radius)))
      continue
    if (frame.pickups.some((q) => Math.abs(q.y - point.y) < 1 && dist(q, point) < FLAG_RADIUS + radius + 1))
      continue
    if (frame.teamFlags.some((q) => dist(q, point) < FLAG_RADIUS + radius + 1)) continue
    if (
      others.some((p) => Math.abs(p.y - point.y) < 5 && dist(p, point) < (attempt < 48 ? 24 : 2.7 * radius))
    )
      continue
    const yaw = angleTo(point, { x: 0, z: 0 })
    const hull = outline(yaw, size)
    if (!hullClear(map, point, hull)) continue
    // All four sides must have a floor. This excludes narrow ledges,
    // slope transitions and thin wall tops while allowing broad decks.
    const supported = (dx: number, dz: number) =>
      Math.abs(support(map, { x: x + dx, z: z + dz, y: point.y + 0.04 }) - point.y) < 0.01
    if (
      !supported(hull.hx, hull.hz) ||
      !supported(hull.hx, -hull.hz) ||
      !supported(-hull.hx, hull.hz) ||
      !supported(-hull.hx, -hull.hz)
    )
      continue
    if (
      attempt < 64 &&
      ![4, 8].every((d) =>
        hullClear(map, { x: x + Math.sin(yaw) * d, y: point.y, z: z - Math.cos(yaw) * d }, hull),
      )
    )
      continue
    return { at: point, yaw }
  }
}

// Retain authored team starts for base-only matches, practice and maps
// with no suitable open sites.
export function spawnPoint(s: State, p: Pilot, random: () => number) {
  const { map, rules } = s
  const others = s.frame.pilots.filter((t) => alive(t) && t !== p)
  if (rules.randomSpawn || p.team === rogue) {
    const free = openGround(s, others, random)
    if (free) return free
  }
  // On a packed custom map a Rogue can use any authored start as a
  // last resort. A start never grants ownership of a base.
  const index = p.team === rogue ? Math.floor(random() * map.bases.length) : rules.teams.indexOf(p.team)
  const site = map.basePlatforms?.[index]?.spawn
  const home = site ? at(site.at, site.floor) : basePosition(map, index)
  let best = home
  let quality = -Infinity
  const flank = p.team !== rogue && others.some((t) => t.team === p.team && !t.bot)
  const bearing = !p.bot
    ? 0
    : flank
      ? Math.atan2(home.x, home.z) + (random() < 0.5 ? 1 : -1) * Math.PI * 0.5
      : random() * Math.PI * 2
  for (let i = 0; i < 25; i++) {
    const a = i * 2.39996 + bearing,
      r = p.bot ? (flank ? 11 : 7.3) + (i % 3) * 3.2 : i === 0 ? 0 : i <= 10 ? 4.1 : 7.15
    const q = { ...home, x: home.x + Math.sin(a) * r, z: home.z + Math.cos(a) * r }
    const yaw = site?.yaw === undefined ? angleTo(q, { x: 0, z: 0 }) : site.yaw * DEG
    if (!hullClear(map, q, outline(yaw, extents())) || Math.abs(support(map, q) - home.y) > 0.01) continue
    const score = others.reduce((v, t) => Math.min(v, dist(q, t)), 100) - r * 0.1
    if (score > quality) {
      quality = score
      best = q
    }
    if (score >= 3.8) break
  }
  return { at: best, yaw: site?.yaw === undefined ? angleTo(best, { x: 0, z: 0 }) : site.yaw * DEG }
}
