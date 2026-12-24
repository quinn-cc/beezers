import type { Layout } from '../shared/content.js'
import { worldMesh } from '../shared/world-mesh.js'
import { angleTo, cast, clear, dist, support, world, wrap } from '../shared/geometry.js'
import { turnFlight } from '../shared/launch.js'
import { inheritLaunch } from '../shared/shots.js'
import { flightLeg } from '../shared/surfaces.js'
import { DT, EYE_HEIGHT, HZ, type Arena, type Position, type XZ } from '../shared/types.js'
import { aimPoint, launchDistance } from '../shared/vision.js'
import { roadSpeed } from './evasion.js'
import { landingRisk, Trial } from './maneuvers.js'
import type { Contact, Observation } from './perception.js'
import type { Driver } from './sensors.js'

interface Edge extends Position {
  out: XZ
}
const cache = new WeakMap<Layout['blocks'], Edge[]>()

// Sample the lips of flat roofs in each building's own coordinate system.
// A point must have room to turn and a lower surface on the outside.
function edges(map: Layout) {
  const old = cache.get(map.blocks)
  if (old) return old
  const spots: Edge[] = []
  if (map.surface) {
    for (const f of worldMesh(map.surface).faces) {
      if (f.driveThrough || f.normal[1] < 0.99 || f.vertices[0][1] < 2) continue
      const [cx, cz] = f.vertices.reduce(([x, z], [u, , v]) => [x + u, z + v], [0, 0])
      for (const [i, [x, y, z]] of f.vertices.entries()) {
        const [u, , v] = f.vertices[(i + 1) % f.vertices.length]
        if (Math.hypot(x - u, z - v) < 9) continue
        const mid = { x: (x + u) / 2, z: (z + v) / 2 }
        const angle = angleTo({ x: cx / f.vertices.length, z: cz / f.vertices.length }, mid)
        const offset = (d: number) => ({ x: mid.x + d * Math.sin(angle), z: mid.z - d * Math.cos(angle), y })
        const point = offset(-3.6),
          out = offset(6)
        if (
          Math.abs(support(map, point) - y) < 0.1 &&
          clear(map, point, 3.2, 2.4) &&
          clear(map, out, 2, 2.4) &&
          support(map, out) < y - 1.5
        )
          spots.push({ ...point, out })
      }
    }
  }
  for (const b of map.blocks) {
    if (b.kind === 'ramp' || b.height < 2 || Math.min(...b.size) < 8) continue
    for (const side of [-1, 1])
      for (const axis of [0, 1]) {
        const width = b.size[1 - axis],
          depth = b.size[axis] / 2
        const samples = width >= 21 ? [-0.32, 0, 0.32] : [0]
        for (const t of samples) {
          const edge = (d: number) => (axis ? world(t * width, side * d, b) : world(side * d, t * width, b))
          const y = b.floor + b.height
          const point = { ...edge(depth - 3.6), y }
          const out = edge(depth + 6)
          if (
            !clear(map, point, 3.2, 2.4) ||
            !clear(map, { ...out, y }, 2, 2.4) ||
            support(map, { ...out, y }) > y - 1.5
          )
            continue
          spots.push({ ...point, out })
        }
      }
  }
  cache.set(map.blocks, spots)
  return spots
}

// A lock can be acquired through a roof. Sweep the muzzle, integrate
// the same bounded turn used by the host, then cast the straight leg
// once the missile has settled on a bearing. Only use an estimated aim point.
export function guidedLane(p: Driver, target: Position, arena: Arena) {
  const { catalog, map } = arena
  const mod = catalog.flags[p.flag]?.shot
  if (!mod?.seek) return false
  const eye = aimPoint(p, arena)
  const ahead = launchDistance(catalog, p.flag)
  const speed = catalog.physics.shotSpeed * (mod.speed ?? 1)
  const q = { ...eye, yaw: p.yaw, pitch: p.pitch, speed }
  const tip = flightLeg(map, q, ahead, !!mod.through, true)
  if (tip.contact <= 1) return false
  Object.assign(q, tip.end)
  inheritLaunch(q, p, mod.inheritVertical ?? catalog.physics.inheritVertical)
  if (q.speed <= 0) return false
  const limit = (catalog.physics.shotRange * (mod.range ?? 1)) / speed
  for (let n = 0; n < 40; n++) {
    turnFlight(q, target, DT * mod.seek)
    const straight =
      Math.abs(wrap(angleTo(q, target) - q.yaw)) < 0.0001 &&
      Math.abs(Math.atan2(target.y - q.y, dist(q, target)) - q.pitch) < 0.0001
    const remaining = Math.hypot(target.y - q.y, dist(q, target))
    const length = straight ? remaining : DT * q.speed
    if (n * DT + length / q.speed > limit + DT) return false
    const leg = flightLeg(map, q, length, !!mod.through, true)
    if (leg.contact <= 1) return false
    if (straight) return n * DT + length / q.speed >= (mod.armingDelay ?? 0)
    Object.assign(q, leg.end)
  }
  return false
}

interface Perch {
  point: Position
  takeoff?: Position
  expires: number
  leaveIfQuiet?: number
}
export class Lookout {
  site?: Perch
  next = 0
}

function throttle(p: Driver, q: Position, arena: Arena) {
  const { catalog, map } = arena
  const motion = catalog.flags[p.flag]?.motion
  const g = map.gravity * (motion?.gravity ?? 1)
  const v = catalog.physics.jump * (motion?.lift ?? 1)
  const square = v * v - 2 * g * (q.y - p.y)
  if (square < 0) return Infinity
  const time = (v + Math.sqrt(square)) / g
  return dist(p, q) / (roadSpeed(p, arena) * time)
}

function plan(p: Driver, lane: Position, arena: Arena, rivals: Contact[], view: Observation, age: number) {
  const options: { point: Edge; score: number }[] = []
  const { map } = arena
  for (const point of edges(map)) {
    const distance = dist(p, point),
      range = dist(point, lane)
    if (distance > 108 || range < 54 || point.y < p.y - 1) continue
    const cost =
      distance + 15 * Math.abs(wrap(angleTo(p, point) - p.yaw)) + 0.23 * Math.abs(range - 122) - point.y * 1.3
    options.push({ point, score: cost })
  }
  options.sort((a, b) => a.score - b.score)
  let attempts = 0
  let approach: { point: Position; takeoff: Position } | undefined
  for (const { point } of options.slice(0, 24)) {
    const from = {
      ...p,
      x: point.x,
      y: point.y,
      z: point.z,
      pitch: 0,
      yaw: angleTo(point, lane),
      vx: 0,
      vy: 0,
      vz: 0,
    }
    if (
      cast(map, aimPoint(from, arena), lane, 0.06, 'solid') ||
      !guidedLane(from, lane, arena) ||
      landingRisk(point, rivals, arena) > 45
    )
      continue
    if (Math.abs(p.y - point.y) < 0.2 && dist(p, point) < 32) {
      if (dist(p, point) < 1.6) return { point }
      const steps = Math.ceil(dist(p, point) / 2)
      if (
        Array.from({ length: steps }, (_, i) => ({
          x: p.x + ((point.x - p.x) * i) / steps,
          y: p.y,
          z: p.z + ((point.z - p.z) * i) / steps,
        })).every((q) => Math.abs(support(map, q) - p.y) < 0.2 && clear(map, q, 2, 2.4))
      )
        return { point }
    }
    if (point.y - p.y < 1) continue
    const drive = throttle(p, point, arena)
    if (drive <= 1 && ++attempts <= 4) {
      const start = { ...p, yaw: angleTo(p, point) }
      const arc = new Trial(start, arena, view, age).jump(drive, 0)
      if (arc && dist(arc.landing, point) < 1.5 && Math.abs(arc.landing.y - point.y) < 0.15) return { point }
    }
    // If the tank is too close to the wall to climb, back up along
    // the outward normal and align for a second approach.
    if (approach || p.y > 0.1) continue
    const a = angleTo(point, point.out)
    const takeoff = { x: point.x + Math.sin(a) * 32, y: 0, z: point.z - Math.cos(a) * 32 }
    if (!clear(map, takeoff, 3.4, 2.4) || dist(p, takeoff) > 82) continue
    const start = { ...p, ...takeoff, yaw: angleTo(takeoff, point) }
    const ratio = throttle(start, point, arena)
    if (ratio <= 1 && ++attempts <= 6) {
      const arc = new Trial(start, arena, { ...view, incoming: [] }, 0).jump(ratio, 0)
      if (arc && dist(arc.landing, point) < 1.5 && Math.abs(arc.landing.y - point.y) < 0.15)
        approach = { point, takeoff }
    }
  }
  return approach
}

export function lookout(
  p: Driver,
  mind: Lookout,
  tick: number,
  rivals: Contact[],
  view: Observation,
  arena: Arena,
  canJump: boolean,
) {
  if (!arena.catalog.flags[p.flag]?.shot.seek || !p.grounded || (!canJump && p.y < 1)) return
  const threat = rivals.filter((q) => !q.shielded).sort((a, b) => dist(a, p) - dist(b, p))[0]
  // Keep a clear escape when an attacker gets inside the arming distance.
  if (threat && dist(p, threat) < 40) {
    mind.site = undefined
    mind.next = tick + HZ
    return
  }
  const lane = threat
    ? { x: threat.x, y: (threat.seen ? threat.y : 0) + EYE_HEIGHT, z: threat.z }
    : { x: arena.map.relay[0], z: arena.map.relay[1], y: EYE_HEIGHT }
  let site = mind.site
  if (site && (site.expires < tick || (site.leaveIfQuiet !== undefined && site.leaveIfQuiet < tick))) {
    mind.site = site = undefined
    mind.next = tick + 4 * HZ
  }
  if (!site && tick >= mind.next) {
    const choice = plan(p, lane, arena, rivals, view, (tick - view.tick) * DT)
    mind.next = tick + HZ * 2
    if (choice) mind.site = site = { ...choice, expires: tick + HZ * 13 }
  }
  if (!site) return
  const { point, takeoff } = site
  if (Math.abs(p.y - point.y) < 0.25) {
    const holding = dist(p, point) < 1.25
    if (holding) site.leaveIfQuiet ??= tick + HZ * 5
    if (holding && threat?.seen) {
      if (guidedLane({ ...p, vx: 0, vz: 0, yaw: angleTo(p, lane) }, lane, arena))
        site.expires = site.leaveIfQuiet = tick + HZ * 5
      else {
        mind.site = undefined
        mind.next = tick
        return
      }
    }
    return { target: holding ? lane : point, holding }
  }
  if (takeoff && dist(p, takeoff) > 2.4) return { target: takeoff }
  const drive = throttle(p, point, arena)
  if (!canJump || drive > 1 || p.y >= point.y) {
    mind.site = undefined
    return
  }
  return { target: point, drive }
}
