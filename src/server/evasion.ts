import { clamp, strike, wrap } from '../shared/geometry.js'
import { extents } from '../shared/motion.js'
import { resistance } from '../shared/wetlands.js'
import { DT, HZ, type Arena, type Position } from '../shared/types.js'
import { forecast, type Segment, type Trail } from './flight-path.js'
import type { Observation } from './perception.js'
import type { Driver } from './sensors.js'

export interface Danger {
  eta: number
  lateral: number
  offset: number
  elevation: number
  bearing: number
  visible: boolean
  banks: number
  warps: number
  speed: number
  rise: number
  guided: boolean
  through: boolean
  stopped: number
  forward: number
  reverse: number
  airborne: number
}

function point(s: Segment, time: number): Position {
  const t = time - s.start
  return { x: s.from.x + s.vx * t, y: s.from.y + s.vy * t, z: s.from.z + s.vz * t }
}

type Hull = ReturnType<typeof extents>
interface Motion {
  x: number
  z: number
  y: number
  g: number
}
function pose(me: Driver, v: Motion, t: number) {
  return {
    x: me.x + v.x * t,
    z: me.z + v.z * t,
    yaw: me.yaw,
    buried: me.buried,
    y: Math.max(0, me.y + t * (v.y - 0.5 * v.g * t)),
  }
}

// Test the same swept hull as the game. For a vertical crossing only
// subdivide the short interval where the horizontal footprints overlap.
// A long rising segment must not count just because it started low.
function contact(
  me: Driver,
  size: Hull,
  motion: Motion,
  trail: Trail,
  s: Segment,
  age: number,
  first: number,
  last: number,
) {
  const dx = s.vx - motion.x,
    dz = s.vz - motion.z
  const x = s.from.x + s.vx * (age - s.start) - me.x
  const z = s.from.z + s.vz * (age - s.start) - me.z
  const speed2 = dx * dx + dz * dz
  const center = speed2 > 1e-9 ? -(x * dx + z * dz) / speed2 : first
  const near = clamp(center, first, last)
  const rx = x + near * dx,
    rz = z + near * dz
  const gap2 = rx * rx + rz * rz,
    radius = size.radius * 0.99
  if (gap2 > radius * radius) return
  const vertical = motion.g || motion.y || s.vy
  const span = vertical ? (2 * radius) / Math.max(Math.sqrt(speed2), 0.001) : 0
  const t0 = vertical ? Math.max(first, Math.floor((near - span) * HZ) / HZ) : first
  const t1 = vertical ? Math.min(last, Math.ceil((near + span) * HZ) / HZ) : last
  const step = vertical ? Math.max(DT, (t1 - t0) / 90) : t1 - t0
  let start = t0
  for (let i = 0; start < t1 - 1e-10 && i < 92; i++) {
    const end = Math.min(
      t1,
      vertical && i === 0 && step === DT ? (Math.floor(start * HZ + 1e-7) + 1) * DT : start + step,
    )
    const t = strike(
      point(s, age + start),
      point(s, age + end),
      pose(me, motion, end),
      size,
      trail.radius,
      pose(me, motion, start),
      trail.guided,
    )
    if (Number.isFinite(t)) {
      const eta = start + t * (end - start)
      const elevation = s.from.y + s.vy * (age + eta - s.start) - pose(me, motion, eta).y
      return {
        eta,
        lateral: Math.sqrt(gap2),
        offset: (rx * dz - rz * dx) / Math.max(0.01, Math.sqrt(speed2)),
        elevation,
      }
    }
    start = end
  }
}

// Evaluate the whole path, including direction changes during the player's
// reaction delay. The motion assumption is ours alone. No future movement
// or private match information is supplied by the projectile's owner.
function scan(
  me: Driver,
  size: Hull,
  motion: Motion,
  observation: Observation,
  age: number,
  arena: Arena,
  horizon: number,
) {
  let best: Danger | undefined
  let limit = horizon
  for (const { trail, seen } of observation.incoming) {
    for (const s of forecast(arena.map, trail)) {
      const first = Math.max(0, Math.max(s.start, trail.unarmed) - age)
      if (first >= limit) break
      const last = Math.min(limit, s.end - age)
      if (last <= first) continue
      const hit = contact(me, size, motion, trail, s, age, first, last)
      if (!hit || hit.eta >= limit) continue
      limit = hit.eta
      best = {
        ...hit,
        bearing: wrap(s.yaw - me.yaw),
        visible: seen,
        banks: s.banks,
        warps: s.warps,
        speed: trail.speed,
        rise: s.vy,
        guided: trail.guided,
        through: trail.through,
        stopped: Infinity,
        forward: Infinity,
        reverse: Infinity,
        airborne: Infinity,
      }
      break
    }
  }
  return best
}

export function roadSpeed(me: Driver, arena: Arena) {
  const mod = arena.catalog.flags[me.flag]?.motion
  const drag = me.grounded && me.y < 0.001 && !me.zoned ? resistance(arena.map, me.x, me.z) : 0
  return (
    arena.catalog.physics.speed *
    (1 - drag) *
    (mod?.speed ?? 1) *
    (me.buried ? 0.52 : 1) *
    (me.teamFlag ? arena.catalog.physics.carrySpeed : 1)
  )
}

export function closestThreat(
  me: Driver,
  observation: Observation,
  age: number,
  arena: Arena,
  drive?: number,
) {
  if (!observation.incoming.length) return
  const m = arena.catalog.flags[me.flag]?.motion
  const size = extents(m)
  const gravity = arena.map.gravity * (m?.gravity ?? 1)
  const motion = { x: me.vx, z: me.vz, y: me.grounded && !me.pitch ? 0 : me.vy, g: me.grounded ? 0 : gravity }
  // Braking or starting can put us in the path of an otherwise harmless
  // return. For responsive ground movement, test the proposed throttle.
  if (drive !== undefined && me.grounded && m?.accel === undefined && m?.traction === undefined) {
    const speed = roadSpeed(me, arena) * Math.max(-0.5, drive)
    motion.x = speed * Math.sin(me.yaw)
    motion.z = -speed * Math.cos(me.yaw)
    motion.y = speed * Math.tan(me.pitch)
  }
  const d = scan(me, size, motion, observation, age, arena, Infinity)
  if (!d || d.eta > 0.8) return d
  // Compare every visible path for each escape, not just the one that
  // would reach our current course first. A second trail may block a lane.
  const test = (v: Motion) => scan(me, size, v, observation, age, arena, 0.86)?.eta ?? Infinity
  if (me.grounded) {
    const speed = roadSpeed(me, arena)
    const x = speed * Math.sin(me.yaw),
      z = -speed * Math.cos(me.yaw)
    d.stopped = test({ x: 0, z: 0, y: 0, g: 0 })
    d.forward = test({ x, z, y: speed * Math.tan(me.pitch), g: 0 })
    d.reverse = test({ x: -0.5 * x, z: -0.5 * z, y: -0.5 * speed * Math.tan(me.pitch), g: 0 })
  }
  const lift = arena.catalog.physics.jump * (m?.lift ?? 1)
  d.airborne = test({ ...motion, y: lift + (me.grounded ? 0 : Math.min(0, me.vy)), g: gravity })
  return d
}

export function evade(me: Driver, d: Danger | undefined, arena: Arena) {
  if (!d || me.shield || me.protected || d.eta > 0.43 || d.airborne < 0.6) return false
  const m = arena.catalog.flags[me.flag]?.motion
  return (m?.lift ?? 1) > 0 && d.eta > DT
}

// Hitting the brakes can be preferable to losing steering for an entire
// jump. Use a different lane only when the trajectory clears it completely.
export function escapeDrive(me: Driver, d: Danger | undefined, leap: boolean) {
  if (!d || me.shield || me.protected || !me.grounded || d.eta > 0.42) return
  if (d.stopped === Infinity && Math.hypot(me.vx, me.vz) > 4) return 0
  if (d.forward === Infinity) return 1
  if (d.reverse === Infinity) return -0.5
  if (!leap && d.stopped > d.eta + 0.14) return 0
}
