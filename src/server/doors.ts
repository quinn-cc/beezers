import type { Flag } from '../shared/content.js'
import { aperture, type Door } from '../shared/door.js'
import { flight, inheritLaunch } from '../shared/shots.js'
import { cast, dist, inside } from '../shared/geometry.js'
import { hullClear, hullSupport, hullRamp, outline } from '../shared/hull.js'
import { extents, insideCover, relocate } from '../shared/motion.js'
import { alive, HZ, position, type Pilot } from '../shared/types.js'
import { shotOrigin } from '../shared/vision.js'
import type { State } from './state.js'

type DoorUse = Extract<Flag['use'], { kind: 'door' }>

function landing(s: State, p: Pilot, door: Door) {
  const { map, frame } = s
  if (door.blockedAt !== undefined && frame.tick >= door.blockedAt) return
  const at = aperture(door, frame.tick)
  if (at.y < 0 || !inside(map, at)) return
  const size = extents(s.catalog.flags[p.flag]?.motion)
  const hull = outline(p.yaw, size)
  // Settle the tracks on low ground directly beneath the aperture. Never
  // slide back along the ray or clamp a tank across the arena boundary.
  const spot = { ...at, y: Math.max(0, at.y - door.eyeHeight) }
  const slope = hullRamp(map, spot, hull, door.eyeHeight + 0.05)
  if (slope && slope.center > spot.y && slope.center <= at.y) spot.y = slope.center
  const floor = hullSupport(map, at, hull)
  if (floor > spot.y && floor <= at.y + 0.015) spot.y = floor
  if (!hullClear(map, spot, hull)) return
  for (const q of frame.pilots) {
    if (q === p || !alive(q) || q.zoned !== p.zoned) continue
    const other = extents(s.catalog.flags[q.flag]?.motion)
    if (
      spot.y < q.y + other.h - q.buried &&
      spot.y + size.h > q.y &&
      dist(spot, q) < Math.hypot(size.r, size.length) + Math.hypot(other.r, other.length)
    )
      return
  }
  return spot
}

function launch(s: State, p: Pilot, use: DoorUse) {
  const { eye, tip, yaw, pitch } = shotOrigin(p, s)
  const ordinary = flight(s.catalog.physics, {}, false)
  const path = { speed: use.speed ?? ordinary.speed * (use.speedScale ?? 1), yaw, pitch }
  inheritLaunch(path, p, use.inheritVertical)
  const { speed } = path
  const { tick } = s.frame
  const duration = Math.min(ordinary.life, (use.range ?? Infinity) / Math.max(0.001, speed))
  const distance = speed * duration
  const flat = distance * Math.cos(path.pitch)
  const end = {
    x: tip.x + Math.sin(path.yaw) * flat,
    z: tip.z - Math.cos(path.yaw) * flat,
    y: tip.y + Math.sin(path.pitch) * distance,
  }
  const lifetime = duration * HZ
  const door: Door = {
    start: tick,
    expires: tick + lifetime,
    from: tip,
    to: end,
    eyeHeight: eye.y - p.y,
    yaw: path.yaw,
  }
  // Custom flags can forbid warping through cover. A hit only affects
  // whether the warp is legal. The ring always flies the full segment.
  if (!use.through) {
    if (cast(s.map, eye, tip, 0.065)) door.blockedAt = tick
    else {
      const hit = cast(s.map, tip, end, 0.065)
      if (hit) door.blockedAt = tick + lifetime * hit.t
    }
  }
  return door
}

export function useDoor(s: State, p: Pilot, use: DoorUse) {
  const door = p.door
  if (!door || s.frame.tick >= door.expires) {
    if (insideCover(p, s)) return
    p.door = launch(s, p, use)
    s.emit('door', p.door.from, p.id, { team: p.team, info: p.flag })
    return
  }
  delete p.door
  const spot = insideCover(p, s) ? undefined : landing(s, p, door)
  if (!spot) {
    s.emit('door', p, p.id, { info: 'blocked' })
    return
  }
  const departure = position(p)
  // Only position changes. Keep heading, spin, jump budget, velocity,
  // reload slots and the player's existing state of motion intact.
  relocate(p, spot)
  p.phaseX = p.x
  p.phaseY = p.y
  p.phaseZ = p.z
  p.gateCd = 0.45
  const hull = outline(p.yaw, extents(s.catalog.flags[p.flag]?.motion))
  p.grounded = p.vy === 0 && Math.abs(p.y - hullSupport(s.map, p, hull)) < 0.001
  s.emit('warp', p, p.id, { team: p.team, info: p.flag, end: departure })
}
