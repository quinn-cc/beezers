import { airTime, warpHeight } from '../../src/shared/flag-flight.js'
import { initialMotion } from '../../src/shared/motion.js'
import { HZ, pos, type Frame } from '../../src/shared/types.js'
import type { Layout } from '../../src/shared/content.js'

// Reproduce the same point in the arrival on either renderer.
export function flagPortalView(frame: Frame, map: Layout, phase = 1) {
  const [, base] = map.bases[0]
  const [pilot, target, pal] = frame.pilots
  Object.assign(pilot, initialMotion(pos(0, base), 0), { pitch: 0.415 })
  Object.assign(target, initialMotion(pos(-10, base - 22), 1.8))
  Object.assign(pal, initialMotion(pos(13, base - 20), -1.6))
  frame.stage = 'play'
  frame.tick = (HZ * airTime(map.gravity, warpHeight) * phase) / 4
  frame.pickups = [
    {
      id: 31,
      x: 0,
      y: 0,
      z: base - 18,
      cooldown: 0,
      flight: { path: 'arrive', start: 0, altitude: warpHeight, landing: 0 },
    },
  ]
}
