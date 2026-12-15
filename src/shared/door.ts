import { clamp, lerpPos } from './geometry.js'
import type { Position } from './types.js'

// Anchors are flight endpoints in cockpit space. Immutable timings let every
// renderer draw the flying aperture at sub-tick intervals, including replays.
export interface Door {
  from: Position
  to: Position
  start: number
  /** Arrival at the map boundary can precede the end of the shot lifetime. */
  stop: number
  expires: number
  yaw: number
  eyeHeight: number
}
export function aperture(door: Door, tick: number): Position {
  const fraction = door.stop <= door.start ? 1 : clamp((tick - door.start) / (door.stop - door.start), 0, 1)
  return lerpPos(door.from, door.to, fraction)
}
