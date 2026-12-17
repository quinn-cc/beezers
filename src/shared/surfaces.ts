import type { Layout } from './content.js'
import { cast, clamp, travelGate, wrap } from './geometry.js'
import { position, type ViewPose } from './types.js'

// Host simulation and local visuals use these surface operations. No vehicles,
// player IDs, locks, mutable match state or hit history enter the ray query.
export type Traveller = ViewPose & { bounces: number; gateCd: number }
export const traceMargin = 0.09
export const surfacesPerTick = 12
export const surfaceEpsilon = 0.0001

export function flightLeg(map: Layout, q: ViewPose, length: number, through: boolean, gates: boolean) {
  const start = position(q)
  const vx = Math.sin(q.yaw) * Math.cos(q.pitch),
    vz = -Math.cos(q.yaw) * Math.cos(q.pitch),
    vy = Math.sin(q.pitch)
  const end = { x: q.x + vx * length, y: q.y + vy * length, z: q.z + vz * length }
  const wall = cast(map, start, end, traceMargin, through ? 'boundary' : 'shot')
  const gate = gates ? travelGate(map, start, end, 0) : null
  const contact = Math.min(wall?.t ?? Infinity, gate?.t ?? Infinity)
  return { start, end, vx, vy, vz, wall, gate, contact }
}

// Caller places q at the contact first. A gate wins an exact tie, and
// a blueprint that opts out of reflections also ignores mirror surfaces.
export function redirect(
  q: Traveller,
  leg: ReturnType<typeof flightLeg>,
  canReflect: boolean,
  beam: boolean,
) {
  const { wall, gate, contact, vx, vy, vz } = leg
  if (gate && gate.t === contact) {
    Object.assign(q, gate.next)
    q.yaw = wrap(q.yaw + gate.turn)
    q.gateCd = beam ? 0 : 0.1
    return 'warp'
  }
  if (
    !wall ||
    !canReflect ||
    (q.bounces <= 0 && !wall.block?.reflect && !wall.reflect) ||
    Math.hypot(wall.nx, wall.ny, wall.nz) < 0.5
  )
    return 'stop'
  q.bounces = Math.max(0, q.bounces - 1)
  const d = 2 * (vx * wall.nx + vy * wall.ny + vz * wall.nz)
  q.yaw = Math.atan2(vx - d * wall.nx, -(vz - d * wall.nz))
  q.pitch = Math.asin(clamp(vy - d * wall.ny, -1, 1))
  q.x += 0.015 * wall.nx
  q.y += 0.015 * wall.ny
  q.z += 0.015 * wall.nz
  return 'bounce'
}
