import * as T from 'three'
import { lightFloats } from '../../src/client/render/gpu/lamplight.js'
import { wakeLimit } from '../../src/client/render/gpu/river.js'
import { refractingSegments } from '../../src/client/render/gpu/waves.js'
import { maxBursts } from '../../src/client/render/gpu/lamps.js'
import { eachRayTriangle, reflectedTanks, maxReflectedTanks } from '../../src/client/render/gpu/bvh.js'
import type { RenderPlan } from '../../src/client/render/gpu/profile.js'
import type { Field } from '../../src/client/render/arena.js'
import { gpu } from './gpu.js'

// The arena is instance zero. Each subsequent entry contains three affine
// rows and a paint colour. The fourth channel of the colour selects a BLAS.
const start = 1060
const stride = 16
export const gasOffset = start + 4 + (1 + maxReflectedTanks) * stride
export const tubeOffset = gasOffset + maxBursts * 8
export const wakeOffset = tubeOffset + refractingSegments * 8
export const lightOffset = wakeOffset + wakeLimit * 8
export const gateOffset = lightOffset + lightFloats
// 4 portal cameras, each with clip, inverse clip and camera-to-world.
export const frameFloats = gateOffset + 4 + 4 * 3 * 16

export class RayScene {
  private level?: number
  private models = new Map<string, number>()
  private identity = new T.Matrix4()
  private tint = new T.Color()
  private count = 0
  private upload(node: T.Object3D, paint?: string) {
    const data: number[] = []
    eachRayTriangle(node, paint !== undefined, paint, (a, b, c, tint) => {
      data.push(a.x, a.y, a.z, tint.r, b.x, b.y, b.z, tint.g, c.x, c.y, c.z, tint.b)
    })
    return data.length ? gpu.rayMesh(new Float32Array(data)) : -1
  }
  private write(w: Float32Array, id: number, matrix: T.Matrix4, paint: T.Color) {
    if (id < 0 || matrix.determinant() === 0) return
    const at = start + 4 + stride * this.count++
    const m = matrix.elements
    for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) w[at + i * 4 + j] = m[j * 4 + i]
    paint.toArray(w, at + 12)
    w[at + 15] = id
  }
  update(field: Field, w: Float32Array, plan: RenderPlan) {
    this.count = 0
    if (plan.tracing) {
      this.level ??= this.upload(field.traceWorld)
      this.write(w, this.level, this.identity, this.tint.set(0xffffff))
      for (const tank of reflectedTanks(field.tanks, field.camera.position, field.reflectionOnly)) {
        let id = this.models.get(tank.rayVariant)
        if (id === undefined) {
          id = tank.trace((root) => this.upload(root, tank.palette.body))
          this.models.set(tank.rayVariant, id)
        }
        this.write(w, id, tank.root.matrixWorld, this.tint.set(tank.palette.body))
      }
    }
    w[start] = this.count
    w[start + 1] = plan.rayReach
    w[start + 2] = plan.ambient ? plan.diffuseReach : 0
    w[start + 3] = plan.specularRays
  }
}
