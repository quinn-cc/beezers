import type { Frame } from '../../src/shared/types.js'
import type { Layout } from '../../src/shared/content.js'
import { DEG, world } from '../../src/shared/geometry.js'
import { initialMotion } from '../../src/shared/motion.js'

// Place a vehicle at the far exit, outside the driver's primary frustum.
export function gateView(frame: Frame, map: Layout, off = 0, away = false) {
  const [me, rival] = frame.pilots
  const [a, b] = map.gates[0]
  frame.pilots = [me, rival]
  frame.pickups = []
  frame.stage = 'play'
  const dist = map.id === 'scarwall' ? 19 : 9
  Object.assign(
    me,
    initialMotion(
      { ...world(off, -dist, a), y: a.floor ?? 0 },
      a.yaw * DEG + Math.PI + Math.atan(off / dist),
    ),
    { pitch: 0.09 },
  )
  Object.assign(rival, initialMotion({ ...world(away ? 36 : 0, -8, b), y: b.floor ?? 0 }, b.yaw * DEG + 1.31))
  me.protected = rival.protected = 0
}
