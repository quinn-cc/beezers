import * as THREE from 'three'
import type { Tank } from '../tank.js'

const row = 1024
export const maxReflectedTanks = 18
type Face = { a: THREE.Vector3; b: THREE.Vector3; c: THREE.Vector3; center: THREE.Vector3; rgb: THREE.Color }
export interface Tree {
  root: number
  end: number
  faces: number
}

// Both renderers trace the same geometry, vertex tints and team paint.
export function eachRayTriangle(
  object: THREE.Object3D,
  model: boolean,
  paint: string | undefined,
  accept: (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, rgb: THREE.Color) => void,
) {
  const body = new THREE.Color(paint ?? 0xffffff)
  object.updateWorldMatrix(true, true)
  const inverse = new THREE.Matrix4().copy(object.matrixWorld).invert()
  object.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.userData.trace) return
    const g = obj.geometry as THREE.BufferGeometry
    const p = g.getAttribute('position'),
      colors = g.getAttribute('color')
    const transform = model ? new THREE.Matrix4().multiplyMatrices(inverse, obj.matrixWorld) : obj.matrixWorld
    const point = (i: number) =>
      new THREE.Vector3().fromBufferAttribute(p, g.index ? g.index.getX(i) : i).applyMatrix4(transform)
    const normal = new THREE.Vector3()
    for (let i = 0, n = g.index?.count ?? p.count; i < n; i += 3) {
      const a = point(i),
        b = point(i + 1),
        c = point(i + 2)
      THREE.Triangle.getNormal(a, b, c, normal)
      if (normal.lengthSq() < 0.01) continue
      const rgb = colors
        ? new THREE.Color().fromBufferAttribute(colors, g.index ? g.index.getX(i) : i)
        : new THREE.Color()
      if (!model) rgb.multiplyScalar(obj.userData.trace === 'courtyard' ? 0.51 : 0.39)
      // A negative red channel marks team paint. All teams share the same mesh.
      else if (Math.abs(rgb.r - body.r) + Math.abs(rgb.g - body.g) + Math.abs(rgb.b - body.b) < 0.003)
        rgb.r = -1
      accept(a, b, c, rgb)
    }
  })
}

export function reflectedTanks(tanks: Map<string, Tank>, eye: THREE.Vector3, reflectionOnly?: Tank) {
  return Array.from(tanks.values())
    .filter(
      (t) => (t.root.visible || t === reflectionOnly) && t.root.position.distanceToSquared(eye) < 160 * 160,
    )
    .sort((a, b) => a.root.position.distanceToSquared(eye) - b.root.position.distanceToSquared(eye))
    .slice(0, maxReflectedTanks)
}

// Stackless BVH. Two RGBA32F texels per branch (min & escape address,
// max & leaf size), then either two child trees or triangle records.
// A miss skips the complete subtree, without a GPU stack or recursion.
export class TriangleAtlas {
  readonly numbers: number[] = []
  private packet(v: THREE.Vector3, w: number) {
    this.numbers.push(v.x, v.y, v.z, w)
  }
  private split(faces: Face[], depth: number) {
    const bounds = new THREE.Box3()
    const centers = new THREE.Box3()
    for (const tri of faces) {
      bounds.expandByPoint(tri.a).expandByPoint(tri.b).expandByPoint(tri.c)
      centers.expandByPoint(tri.center)
    }
    bounds.expandByScalar(0.00025)
    const start = this.numbers.length
    const leaf = faces.length <= 4 || depth >= 24
    this.packet(bounds.min, 0)
    this.packet(bounds.max, leaf ? faces.length : 0)
    if (leaf) {
      for (const { a, b, c, rgb } of faces) {
        this.packet(a, rgb.r)
        this.packet(b.sub(a), rgb.g)
        this.packet(c.sub(a), rgb.b)
      }
    } else {
      const span = centers.getSize(new THREE.Vector3())
      const axis = span.x > span.y && span.x > span.z ? 'x' : span.y > span.z ? 'y' : 'z'
      const cut = (centers.max[axis] + centers.min[axis]) * 0.5
      let mid = 0
      for (let i = 0; i < faces.length; i++)
        if (faces[i].center[axis] < cut) {
          const a = faces[mid]
          faces[mid++] = faces[i]
          faces[i] = a
        }
      if (mid === 0 || mid === faces.length) mid = faces.length >> 1
      this.split(faces.slice(0, mid), depth + 1)
      this.split(faces.slice(mid), depth + 1)
    }
    this.numbers[start + 3] = this.numbers.length / 4
  }
  add(object: THREE.Object3D, model = false, paint?: string): Tree {
    const faces: Face[] = []
    eachRayTriangle(object, model, paint, (a, b, c, rgb) => {
      const center = new THREE.Vector3()
        .addVectors(a, b)
        .add(c)
        .multiplyScalar(1 / 3)
      faces.push({ a, b, c, center, rgb })
    })
    const root = this.numbers.length / 4
    if (faces.length) this.split(faces, 0)
    return { root, end: this.numbers.length / 4, faces: faces.length }
  }
  texture(reserve = 0) {
    const height = Math.max(1, Math.ceil((this.numbers.length + reserve) / (4 * row)))
    const data = new Float32Array(height * row * 4)
    data.set(this.numbers)
    const tex = new THREE.DataTexture(data, row, height, THREE.RGBAFormat, THREE.FloatType)
    tex.name = 'Triangle BVH'
    tex.needsUpdate = true
    return tex
  }
}

export class SceneIndex {
  private atlas = new TriangleAtlas()
  private models = new Map<string, Tree>()
  private texture?: THREE.DataTexture
  private uploaded = false
  private count = 0
  private inverse = Array.from({ length: maxReflectedTanks }, () => new THREE.Matrix4())
  private spheres = Array.from({ length: maxReflectedTanks }, () => new THREE.Vector4())
  private readonly box = new THREE.Box3()
  private readonly sphere = new THREE.Sphere()
  private paint = Array.from({ length: maxReflectedTanks }, () => new THREE.Vector4())
  private color = new THREE.Color()
  readonly environment: Tree
  readonly uniforms = {
    triangles: { value: null as THREE.DataTexture | null },
    worldEnd: { value: 0 },
    instanceCount: { value: 0 },
    inverseModel: { value: this.inverse },
    modelPaint: { value: this.paint },
    modelBounds: { value: this.spheres },
  }
  constructor(world: THREE.Group) {
    this.environment = this.atlas.add(world)
    this.uniforms.worldEnd.value = this.environment.end
    this.count = this.environment.faces
  }
  update(tanks: Map<string, Tank>, eye: THREE.Vector3, reflectionOnly?: Tank) {
    const start = this.atlas.numbers.length
    // Index compact hulls once at entry. The atlas is shared by all instances
    // of a model, even as the visual mesh changes at close range.
    for (const tank of tanks.values()) {
      if (this.models.has(tank.rayVariant) || this.count >= 180000) continue
      const tree = tank.trace((root) => this.atlas.add(root, true, tank.palette.body))
      this.models.set(tank.rayVariant, tree)
      this.count += tree.faces
    }
    const nearby = reflectedTanks(tanks, eye, reflectionOnly)
    let count = 0
    for (const tank of nearby) {
      const id = tank.rayVariant
      const tree = this.models.get(id)
      if (!tree?.faces) continue
      tank.root.updateWorldMatrix(true, false)
      this.inverse[count].copy(tank.root.matrixWorld).invert()
      const base = tree.root * 4
      this.box.min.fromArray(this.atlas.numbers, base)
      this.box.max.fromArray(this.atlas.numbers, base + 4)
      const bounds = this.box.getBoundingSphere(this.sphere).applyMatrix4(tank.root.matrixWorld)
      this.spheres[count].set(bounds.center.x, bounds.center.y, bounds.center.z, bounds.radius ** 2 + 0.001)
      const c = this.color.set(tank.palette.body)
      this.paint[count++].set(c.r, c.g, c.b, tree.root)
    }
    this.uniforms.instanceCount.value = count
    // The atlas only grows. Reserve space once and upload just the new
    // rows when a driver first picks up a flag, keeping all escape offsets
    // and the large terrain texture intact.
    const end = this.atlas.numbers.length
    if (!this.texture || end > this.texture.image.data!.length) {
      this.texture?.dispose()
      this.texture = this.atlas.texture(4 * row * 384)
      this.uploaded = false
      this.texture.onUpdate = () => {
        this.uploaded = true
      }
      this.uniforms.triangles.value = this.texture
    } else if (end > start) {
      const dst = this.texture.image.data!
      for (let k = start; k < end; k++) dst[k] = this.atlas.numbers[k]
      // If this texture hasn't had a first upload, the entire arena still
      // needs to be transferred, even if the camera was hidden for a frame.
      if (this.uploaded)
        for (let k = start; k < end;) {
          const span = Math.min(end - k, row * 4 - (k % (row * 4)))
          this.texture.addUpdateRange(k, span)
          k += span
        }
      this.texture.needsUpdate = true
    }
    return this.count
  }
  dispose() {
    this.texture?.dispose()
  }
}
