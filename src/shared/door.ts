import { clamp, lerpPos } from './geometry.js'
import type { Position } from './types.js'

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
