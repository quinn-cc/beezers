import * as THREE from 'three'
import type { Fireball } from './lamps.js'
import { plumeSlots } from './prelight.js'

// All visible plumes are integrated along camera rays. Only the nearest
// four need a separate cache for sunlight and internal scattering.
export function plumeWeight(distance: number) {
  return 1 - THREE.MathUtils.smoothstep(distance, 46, 70)
}

export class PlumeSelection {
  private frustum = new THREE.Frustum()
  private matrix = new THREE.Matrix4()
  private bounds = new THREE.Sphere()

  update(bursts: Fireball[], camera: THREE.PerspectiveCamera, dt: number, enabled: boolean) {
    if (!bursts.length) return
    if (!enabled) {
      for (const burst of bursts) burst.volume = 0
      return
    }
    this.frustum.setFromProjectionMatrix(
      this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    )
    // Give an established volume a small advantage over a similarly placed
    // newcomer. Prefer a fresh flash in view to an old, nearly spent column.
    const ranked = bursts
      .map((burst) => {
        const { x, y, z, age, volume } = burst
        this.bounds.center.set(x, y + 2 + age * 2.91, z)
        this.bounds.radius = 11
        const distance = this.bounds.center.distanceTo(camera.position)
        const score = distance + (this.frustum.intersectsSphere(this.bounds) ? 0 : 42) + age * 11 - volume * 4
        return { burst, score, weight: burst.mushroom ? 0 : plumeWeight(distance) }
      })
      .sort((a, b) => a.score - b.score)
    const step = dt * 9
    let capacity = plumeSlots
    let wanted = plumeSlots
    for (const target of ranked) {
      if (target.weight > 0 && wanted-- <= 0) target.weight = 0
      const { burst, weight } = target
      if (burst.volume > weight) burst.volume = Math.max(weight, burst.volume - step)
      if (burst.volume > 0) capacity--
    }
    for (const { burst, weight } of ranked) {
      if (weight <= burst.volume) continue
      if (!burst.volume) {
        if (!capacity) continue
        capacity--
      }
      burst.volume = burst.age <= dt ? weight : Math.min(weight, burst.volume + step)
    }
  }
}
