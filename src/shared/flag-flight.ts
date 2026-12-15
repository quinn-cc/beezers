import type { FlagFlight } from './types.js'
import { HZ } from './types.js'
import { clamp, mix } from './geometry.js'

export const warpHeight = 11
export const warpRadius = 7.5
export const airTime = (gravity: number, height = warpHeight) => Math.sqrt((8 * height) / gravity)

// A flight is defined in host ticks, including the future start of a
// replacement. A late join, replay or missed snapshot gets the same pose.
export function flightPose(f: FlagFlight, gravity: number, tick: number) {
  const duration = airTime(gravity, f.altitude)
  const t = clamp((tick - f.start) / (HZ * duration), 0, 1)
  if (f.path === 'drop') {
    const velocity = (f.landing - (f.launch ?? f.landing) + 4 * f.altitude * (1 - 2 * t)) / duration
    return {
      velocity,
      y: mix(f.launch ?? f.landing, f.landing, t) + 4 * f.altitude * t * (1 - t),
      opacity: 1,
      portal: 0,
    }
  }
  // Materialization and dematerialization are time-reversed. The portal
  // grows for the first quarter, collapses over the next and is gone
  // before the flag descends. A raised deck shifts the whole trajectory.
  const u = f.path === 'arrive' ? t : 1 - t
  const fall = Math.max(0, u * 2 - 1)
  const velocity = ((f.path === 'arrive' ? -1 : 1) * 4 * f.altitude * fall) / duration
  return {
    velocity,
    y: f.landing + f.altitude * (1 - fall * fall),
    opacity: Math.min(1, u * 4),
    portal: Math.max(0, 1 - Math.abs(u * 4 - 1)),
  }
}
