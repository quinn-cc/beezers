import { rebounds } from '../shared/shots.js'
import { cast, clamp, lerpPos, mix, travelGate, wrap } from '../shared/geometry.js'
import {
  DT,
  BROADCAST_EVERY,
  type GameEvent,
  type Pilot,
  type Arena,
  type Position,
  type Shot,
} from '../shared/types.js'
import { shotOrigin } from '../shared/vision.js'

function span(a: Position, b: Position) {
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
}

// The local camera runs ahead of the displayed server frame. As the driver
// turns or jumps, hide a small lateral disagreement at the start only. Keep
// the actual depth and never shift a launch through scenery or across a gate.
function sightline(start: Position, viewer: Pilot, arena: Arena) {
  const { eye, tip, ahead } = shotOrigin(viewer, arena)
  const dx = tip.x - eye.x,
    dy = tip.y - eye.y,
    dz = tip.z - eye.z
  const depth = ((start.x - eye.x) * dx + (start.y - eye.y) * dy + (start.z - eye.z) * dz) / ahead
  if (depth < 0.61 || Math.abs(depth - ahead) > 3.5) return start
  const axis = lerpPos(eye, tip, depth / ahead)
  const deviation = span(start, axis)
  if (
    deviation < 1e-6 ||
    deviation > 1.35 ||
    cast(arena.map, eye, axis, 0.09, 'shot') ||
    cast(arena.map, start, axis, 0.09, 'shot') ||
    travelGate(arena.map, start, axis, 0)
  )
    return start
  return axis
}

// Interpolation is presentation only. Only the host can create a shot, resolve
// a collision or redirect a flight. Preserve discontinuities through portals.
export function displayShot(
  q: Shot,
  old: Shot | undefined,
  k: number,
  events: GameEvent[],
  arena: Arena,
  viewer?: Pilot,
): Shot {
  if (k >= 1) return q
  if (q.gateCd > (old?.gateCd ?? 0)) return q
  let start: Position
  if (old) {
    start = old
    if (span(old, q) >= 14) return q
  } else {
    if ((q.kind !== 'bolt' && q.kind !== 'wave') || q.maxLife - q.life > DT * BROADCAST_EVERY + 0.0011)
      return q
    const event = events.find((e) => e.shot === q.id && e.kind === 'fire')
    if (!event) return q
    start = event
  }
  const life = mix(old?.life ?? q.maxLife, q.life, k)
  if (q.kind === 'wave')
    return {
      ...q,
      life,
      radius: mix(old?.radius ?? arena.catalog.flags[q.flag]?.shot.startRadius ?? 0, q.radius, k),
    }
  const previousBounces = old?.bounces ?? rebounds(arena.catalog.flags[q.flag]?.shot, arena.rules.ricochet)
  if (q.bounces !== previousBounces || !q.bounces) {
    const contacts = events.filter((e) => e.shot === q.id && e.kind === 'bounce')
    if (contacts.length) {
      const path = [start, ...contacts, q]
      let distance = 0
      for (let i = 1; i < path.length; i++) distance += span(path[i - 1], path[i])
      distance *= k
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1],
          b = path[i]
        const length = span(a, b)
        if (distance <= length && length > 1e-5) {
          const yaw = Math.atan2(b.x - a.x, a.z - b.z)
          const pitch = Math.asin(clamp((b.y - a.y) / length, -1, 1))
          return { ...q, ...lerpPos(a, b, distance / length), yaw, pitch, life }
        }
        distance -= length
      }
      return q
    }
    if (q.bounces !== previousBounces) return q
  }
  if (!old && viewer?.id === q.owner && viewer.hp > 0 && viewer.flag === q.flag) {
    start = sightline(start, viewer, arena)
  }
  return {
    ...q,
    ...lerpPos(start, q, k),
    life,
    yaw: old ? old.yaw + wrap(q.yaw - old.yaw) * k : q.yaw,
    pitch: old ? mix(old.pitch, q.pitch, k) : q.pitch,
  }
}
