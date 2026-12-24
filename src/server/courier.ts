import { angleTo, clamp, dist, support, travelGate, wrap } from '../shared/geometry.js'
import { hullClear, outline } from '../shared/hull.js'
import { extents } from '../shared/motion.js'
import { HZ, type Arena, type Position, type XZ } from '../shared/types.js'
import { resistance } from '../shared/wetlands.js'
import { roadSpeed } from './evasion.js'
import type { Contact } from './perception.js'
import type { Driver } from './sensors.js'

// A jump or a spawn can put the driver on an unconnected roof above
// the ground route. Find a reachable edge instead of orbiting a point
// directly underneath. Stop probing at a wall, a gate or the course rim.
export function deckExit(p: Driver, waypoint: XZ, arena: Arena) {
  if (
    !p.grounded ||
    Math.abs(p.pitch) >= 0.01 ||
    !('y' in waypoint) ||
    typeof waypoint.y !== 'number' ||
    p.y - waypoint.y <= 4
  )
    return
  const { catalog, map } = arena
  const hull = outline(p.yaw, extents(catalog.flags[p.flag]?.motion))
  const speed = roadSpeed(p, arena)
  for (const drive of [0.5, -Math.min(0.5, catalog.physics.reverse)]) {
    if (!drive) continue
    const dx = Math.sign(drive) * Math.sin(p.yaw)
    const dz = -Math.sign(drive) * Math.cos(p.yaw)
    let last: Position = p
    for (let step = 2; step <= 42; step += 2) {
      const q = { x: p.x + step * dx, z: p.z + step * dz, y: p.y }
      if (!hullClear(map, q, hull) || travelGate(map, last, q, hull.r)) break
      if (p.y - support(map, q) > 2) {
        const seconds = Math.min(4, (step + 3) / (Math.abs(drive) * speed))
        return { drive, ticks: Math.ceil(HZ * seconds) }
      }
      last = q
    }
  }
}

// A carrier can leave the ground going backwards and turn to face the
// route before landing. Horizontal velocity and spin are fixed at launch.
// Check the public course, never the future actions of another player.
export function courierJump(p: Driver, waypoint: XZ, rivals: Contact[], arena: Arena) {
  const { map, rules, catalog } = arena
  const { physics } = catalog
  if (
    !rules.jump ||
    !p.teamFlag ||
    p.flag ||
    !p.grounded ||
    Math.abs(p.pitch) > 0.01 ||
    physics.acceleration ||
    physics.turnAcceleration ||
    !rivals.some((r) => dist(r, p) < (r.seen ? 120 : 75))
  )
    return
  const time = (2 * physics.jump) / map.gravity
  const reach = roadSpeed(p, arena) * time
  const crown = rules.mode === 'crown'
  const angle = wrap(angleTo(p, waypoint) - p.yaw)
  const size = extents()
  const distance = dist(p, waypoint)
  const along = Math.cos(angle) * distance
  const drive = clamp(along / reach, -physics.reverse, 1)
  if (!crown && (Math.abs(drive) * reach < 32 || Math.abs(Math.sin(angle)) > 0.12)) return
  // Ground drag changes the launch spin. Motion samples the heading
  // halfway through that tick, then preserves the horizontal velocity.
  const drag = p.y < 0.001 ? resistance(map, p.x, p.z) : 0
  const fullTurn = physics.turn * (1 - 0.45 * drag)
  const turn = clamp(angle / (fullTurn * time), -1, 1)
  const spin = turn * fullTurn
  const heading = p.yaw + spin / (2 * HZ)

  function check(throttle: number) {
    // Bound the projection work even with custom gravity and jump power.
    if (Math.abs(throttle) * reach > 144 || !throttle) return
    const x = throttle * reach * Math.sin(heading)
    const z = -throttle * reach * Math.cos(heading)
    const landing = { x: p.x + x, y: p.y, z: p.z + z }
    if (Math.abs(support(map, landing) - p.y) > 0.1) return
    let last: Position = p
    const steps = Math.max(8, Math.ceil((Math.abs(throttle) * reach) / 3))
    for (let i = 1; i <= steps; i++) {
      const u = i / steps
      const t = time * u
      const point = { x: p.x + u * x, z: p.z + u * z, y: p.y + t * (physics.jump - map.gravity * t * 0.5) }
      const hull = outline(p.yaw + spin * t, size)
      if (!hullClear(map, point, hull) || travelGate(map, last, point, size.r)) return
      last = point
    }
    return { drive: throttle, turn, landing }
  }
  if (!crown) return check(drive)
  // In Crown there is no fixed finish. Compare only the opponents'
  // latest public positions, and avoid landing in a cluster.
  let best: ReturnType<typeof check>
  let gap = -Infinity
  for (const speed of [1, -physics.reverse, 0.5]) {
    const choice = check(speed)
    if (!choice) continue
    let d = Infinity
    for (const rival of rivals) d = Math.min(d, dist(rival, choice.landing))
    if (d > gap) {
      best = choice
      gap = d
    }
  }
  return best
}
