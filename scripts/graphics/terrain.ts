// The same poses exercise both graphics backends with a moving target,
// a submerged crossing and a fully visible bank in the near field.
import type { Frame, Pilot } from '../../src/shared/types.js'
import { pos } from '../../src/shared/types.js'
import { initialMotion } from '../../src/shared/motion.js'

export const wetViews = ['ford', 'basin', 'river', 'ripples', 'mud', 'viaduct'] as const

export function terrainView(scene: string, frame: Frame, t = 0) {
  const [driver, other, third, far] = frame.pilots
  const put = (p: Pilot, x: number, z: number, yaw: number, y = 0, pitch = 0, speed = 0) => {
    const vx = Math.sin(yaw) * speed,
      vz = -Math.cos(yaw) * speed
    Object.assign(p, initialMotion(pos(x + t * vx, z + t * vz, y), yaw), { pitch, vx, vz, protected: 0 })
  }
  frame.stage = 'play'
  frame.pickups.length = 0
  put(driver, -4, 94, 0.23, 0, -0.033)
  put(other, -1, 81, 1.62, 0, 0, 22)
  put(third, 33, 74, 0.48, 0, 0, 19)
  put(far, 58, 106, 0.64)
  switch (scene) {
    case 'basin':
      put(driver, -51, 149, 0.36, 48, -0.47)
      break
    case 'river':
      put(driver, -24, 78, 1.71, 0.48, -0.101)
      break
    case 'ripples':
      put(driver, -14, 83, 1.52, 0, -0.063, 22)
      break
    case 'mud':
      put(driver, -51, 107, 0.46, 1.16, -0.222)
      put(other, -45, 97, 1.45, 0, 0, 18)
      break
    case 'viaduct':
      put(driver, 9, 86, 1.46)
      put(other, 24, 76, -1.52, 0, 0, 23)
      break
  }
}
