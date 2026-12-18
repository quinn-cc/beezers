import type { Layout } from './content.js'
import { cast, clamp, travelGate, wrap } from './geometry.js'
import { position, type ViewPose } from './types.js'

// Host simulation and local visuals use these surface operations. No vehicles,
// player IDs, locks, mutable match state or hit history enter the ray query.
export type Traveller = ViewPose & { bounces: number; gateCd: number }
export const traceMargin = 0.09
export const surfaceEpsilon = 0.0001
const separation = 0.015

// A 3D corner can require a correction along each axis at the same point.
// More contacts without even clearing the separation offset mean the shot
// is wedged in overlapping geometry or cycling through coincident gates.
export class SurfaceProgress {
  private stuck = 0
  advances(distance: number) {
    this.stuck = distance < separation ? this.stuck + 1 : 0
    return this.stuck <= 3
  }
}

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
    (q.bounces === 0 && !wall.block?.reflect && !wall.reflect) ||
    Math.hypot(wall.nx, wall.ny, wall.nz) < 0.5
  )
    return 'stop'
  if (q.bounces !== 0) q.bounces--
  const d = 2 * (vx * wall.nx + vy * wall.ny + vz * wall.nz)
  q.yaw = Math.atan2(vx - d * wall.nx, -(vz - d * wall.nz))
  q.pitch = Math.asin(clamp(vy - d * wall.ny, -1, 1))
  q.x += separation * wall.nx
  q.y += separation * wall.ny
  q.z += separation * wall.nz
  return 'bounce'
}
