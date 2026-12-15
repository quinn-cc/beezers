import type { Flag } from '../shared/content.js'
import { aperture, type Door } from '../shared/door.js'
import { flight, inheritLaunch } from '../shared/shots.js'
import { cast, clamp, dist, lerpPos } from '../shared/geometry.js'
import { hullClear, hullSupport, hullRamp, outline } from '../shared/hull.js'
import { extents, insideCover, relocate } from '../shared/motion.js'
import { alive, HZ, position, type Pilot, type Position } from '../shared/types.js'
import { shotOrigin } from '../shared/vision.js'
import type { State } from './state.js'

type DoorUse = Extract<Flag['use'], { kind: 'door' }>

// Keep the landing at the actual aperture during flight. Back up for
// clearance only when a stationary ring is against the arena boundary.
function landing(s: State, p: Pilot, at: Position, door: Door, checkPilots: boolean) {
  const { map } = s
  const size = extents(s.catalog.flags[p.flag]?.motion)
  const hull = outline(p.yaw, size)
  const span = dist(at, door.from)
  const parked = s.frame.tick >= door.stop
  const maxBack = checkPilots && !parked ? 0 : Math.min(span, 2 * size.radius)
  for (let back = 0; back <= maxBack + 1e-6; back += 0.2) {
    const fraction = back ? Math.max(0, 1 - back / span) : 1
    const spot = lerpPos(door.from, at, fraction)
    if (checkPilots && parked) {
      // At a grazing angle, backing up along the ray can miss the arena
      // entirely. Fit the current heading against the edge on arrival.
      const x = map.size[0] / 2 - hull.hx,
        z = map.size[1] / 2 - hull.hz
      spot.x = clamp(spot.x, -x, x)
      spot.z = clamp(spot.z, -z, z)
    }
    spot.y = Math.max(0, spot.y - door.eyeHeight)
    const slope = hullRamp(map, spot, hull, door.eyeHeight + 0.05)
    if (slope && slope.center > spot.y) spot.y = slope.center
    const floor = hullSupport(map, { ...spot, y: spot.y + door.eyeHeight }, hull)
    // Never shift a landing above the path of the aperture.
    if (floor > spot.y && floor <= at.y + 0.015) spot.y = floor
    if (!hullClear(map, spot, hull)) continue
    if (
      checkPilots &&
      s.frame.pilots.some((q) => {
        if (q === p || !alive(q) || q.zoned !== p.zoned) return false
        const other = extents(s.catalog.flags[q.flag]?.motion)
        return (
          spot.y < q.y + other.h - q.buried &&
          spot.y + size.h > q.y &&
          dist(spot, q) < Math.hypot(size.r, size.length) + Math.hypot(other.r, other.length)
        )
      })
    )
      continue
    return { spot, fraction }
  }
}

function launch(s: State, p: Pilot, use: DoorUse) {
  const { eye, tip, yaw, pitch } = shotOrigin(p, s)
  const ordinary = flight(s.catalog.physics, {}, false)
  const path = { speed: use.speed ?? ordinary.speed * (use.speedScale ?? 1), yaw, pitch }
  inheritLaunch(path, p, use.inheritVertical)
  const { speed } = path
  const { tick } = s.frame
  const eyeHeight = eye.y - p.y
  const duration = Math.min(ordinary.life, (use.range ?? Infinity) / Math.max(0.001, speed))
  const distance = speed * duration
  const flat = distance * Math.cos(path.pitch)
  const end = {
    x: tip.x + Math.sin(path.yaw) * flat,
    z: tip.z - Math.cos(path.yaw) * flat,
    y: tip.y + Math.sin(path.pitch) * distance,
  }
  // Fly through map geometry, including any wall between the eye and tip.
  // The world floor and perimeter can park a portal before it times out.
  const mode = use.through ? 'boundary' : 'solid'
  if (cast(s.map, eye, tip, 0.065, mode)) return
  const hit = cast(s.map, tip, end, 0.065, mode)
  let fraction = hit?.t ?? 1
  if (end.y < eyeHeight && end.y < tip.y) {
    fraction = Math.min(fraction, Math.max(0, (tip.y - eyeHeight) / (tip.y - end.y)))
  }
  const door: Door = {
    start: tick,
    stop: tick + duration * HZ * fraction,
    expires: tick + Math.ceil(ordinary.life * HZ - 1e-7),
    from: tip,
    to: lerpPos(tip, end, fraction),
    eyeHeight,
    yaw: path.yaw,
  }
  // A parked marker should remain reachable with the entire tank, not
  // just the portal's center. Never reject the whole flight because
  // the far end is obstructed. A crossing can be used en route.
  if (fraction < 1 || duration < ordinary.life) {
    const fit = landing(s, p, door.to, door, false)
    if (fit) {
      // Shorten time and distance together. A platform can raise a
      // landing tank, but must never steer the portal towards its roof.
      door.to = lerpPos(door.from, door.to, fit.fraction)
      door.stop = tick + duration * HZ * fraction * fit.fraction
    } else if (!use.through) return
  }
  return door
}

export function useDoor(s: State, p: Pilot, use: DoorUse) {
  if (insideCover(p, s)) return
  if (p.door && s.frame.tick >= p.door.expires) delete p.door
  const door = p.door
  if (!door) {
    const next = launch(s, p, use)
    if (next) {
      p.door = next
      s.emit('door', next.from, p.id, { team: p.team, info: p.flag })
      return
    }
  } else {
    const spot = landing(s, p, aperture(door, s.frame.tick), door, true)?.spot
    if (spot) {
      delete p.door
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
      return
    }
  }
  s.emit('door', p, p.id, { info: 'blocked' })
}
