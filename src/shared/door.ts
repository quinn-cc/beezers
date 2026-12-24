import type { Flag } from './content.js'
import { cast, clamp, lerpPos } from './geometry.js'
import { flight, inheritLaunch } from './shots.js'
import { HZ, type Arena, type Pilot, type Position, type ViewPose } from './types.js'
import { aimPoint, shotOrigin } from './vision.js'

export type DoorUse = Extract<Flag['use'], { kind: 'door' }>

// Anchors are flight endpoints in cockpit space. Immutable timings let every
// renderer draw the flying aperture at sub-tick intervals, including replays.
export interface Door {
  from: Position
  to: Position
  start: number
  expires: number
  /** Earliest tick disallowed by a custom flag's clear-path rule. */
  blockedAt?: number
  yaw: number
  eyeHeight: number
}
export function aperture(door: Door, tick: number): Position {
  const lifetime = door.expires - door.start
  const fraction = lifetime > 0 ? clamp((tick - door.start) / lifetime, 0, 1) : 1
  return lerpPos(door.from, door.to, fraction)
}

// The preview and the host use the same ray, velocity and lifetime. Only the
// host can warp a pilot or resolve contacts along this path.
export function launchDoor(arena: Arena, p: Pilot, use: DoorUse, tick: number, view?: ViewPose): Door {
  const { eye, tip, yaw, pitch } = shotOrigin(p, arena, view)
  const ordinary = flight(arena.catalog.physics, {}, false)
  const path = { speed: use.speed ?? ordinary.speed * (use.speedScale ?? 1), yaw, pitch }
  inheritLaunch(path, p, use.inheritVertical)
  const { speed } = path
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
    eyeHeight: aimPoint(p, arena).y - p.y,
    yaw: path.yaw,
  }
  // Custom flags can forbid warping through cover. A hit only affects
  // whether the warp is legal. The ring always flies the full segment.
  if (!use.through) {
    if (cast(arena.map, eye, tip, 0.065)) door.blockedAt = tick
    else {
      const hit = cast(arena.map, tip, end, 0.065)
      if (hit) door.blockedAt = tick + lifetime * hit.t
    }
  }
  return door
}
