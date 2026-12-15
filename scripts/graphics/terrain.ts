// The same poses exercise both graphics backends with a moving target,
// a submerged crossing and a fully visible bank in the near field.
import type { Frame, Pilot } from '../../src/shared/types.js'
import { pos } from '../../src/shared/types.js'
import { initialMotion } from '../../src/shared/motion.js'

export const nightViews = [
  'moon',
  'pass',
  'tunnel',
  'tunnel-narrow',
  'tunnel-tiny',
  'mouth',
  'bend',
  'lamps',
  'turn',
  'roof',
  'exitLane',
] as const
export const abbeyViews = ['abbey', 'court', 'nave', 'rose', 'crypt', 'abbey-vista', 'galleries'] as const
export const crossingViews = [
  'cross-meadow',
  'cross-viaduct',
  'cross-gate',
  'cross-deck',
  'cross-vista',
  'cross-base',
] as const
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
  if (abbeyViews.some((s) => s === scene)) {
    put(driver, -14, 150, Math.PI - 0.19, 0, 0.072)
    put(other, 20, 176, -0.4)
    put(third, -8, 172, -0.2)
    put(far, 42, 250, 1.62)
    if (scene === 'court') {
      put(driver, -14, 156, 2.99, 1.6, 0.07)
      put(other, 0, 178, -0.8)
      put(third, -16, 177, 2.63)
      put(far, 46, 247, 2.5)
    }
    if (scene === 'nave') put(driver, 0, 94, 0.26, 0, 0.08)
    if (scene === 'rose') put(driver, 75, 78, 0.24, 0, 0.29)
    if (scene === 'crypt') put(driver, 219, 138, 0.014)
    if (scene === 'abbey-vista') put(driver, -183, 290, 0.51, 119, -0.41)
    if (scene === 'galleries') put(driver, 118, 188, -0.34, 20, -0.11)
    return
  }
  if (crossingViews.some((s) => s === scene)) {
    put(driver, -47, 16, 1.42, 0, 0.084)
    put(other, 11, 48, -0.4)
    put(third, -26, 14, 1.23)
    put(far, 37, 49, 1.62)
    if (scene === 'cross-viaduct') {
      put(driver, 91, 94, -0.797, 31.15, -0.086)
      put(other, 79, 74, 1.93, 28)
      put(third, 69, 74, -1.03, 28)
      put(far, 52, 51, 2.76, 28)
    }
    if (scene === 'cross-gate') put(driver, 267, 282, 2.19)
    if (scene === 'cross-deck') put(driver, 51, 51, -Math.PI / 4, 28, 0.025)
    if (scene === 'cross-vista') put(driver, -209, 368, 0.56, 188, -0.45)
    if (scene === 'cross-base') put(driver, 0, 164, Math.PI - 0.04, 0, 0.1)
    return
  }
  if (nightViews.some((s) => s === scene)) {
    put(driver, 0, 158, 0)
    put(other, 40, 135, -0.55)
    put(third, -12, 145, 1.15)
    put(far, 35, 37, -1.7)
    if (scene === 'pass') put(driver, -43, 179, 0.26, 52, -0.495)
    if (scene.startsWith('tunnel')) {
      put(driver, 0, 111, 0.024)
      driver.flag = scene.split('-')[1] ?? ''
    }
    if (scene === 'mouth') put(driver, 0, 137, 0.021)
    if (scene === 'bend') put(driver, -2, 73, 1.44)
    if (scene === 'turn') put(driver, -2, 81, 0.62)
    if (scene === 'roof') put(driver, 19, 122, -0.068, 9.5)
    if (scene === 'lamps') {
      put(driver, -1, 117, 0.082)
      put(other, 1.3, 95, Math.PI - 0.12)
    }
    if (scene === 'exitLane') put(driver, 22, 62, 0)
    return
  }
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
