import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

export type V3 = [number, number, number]
export type Color = string | number | THREE.Color
const geomCache = new Map<string, THREE.BufferGeometry>()
function cached(key: string, factory: () => THREE.BufferGeometry) {
  let result = geomCache.get(key)
  if (!result) {
    const raw = factory()
    result = raw.index ? raw.toNonIndexed() : raw
    geomCache.set(key, result)
  }
  return result
}
export const box = () => cached('b', () => new THREE.BoxGeometry())
export const drum = (steps = 16, taper = 1) =>
  cached('c' + steps + ':' + taper, () => new THREE.CylinderGeometry(0.5 * taper, 0.5, 1, steps))
export const orb = (detail = 16) =>
  cached('s' + detail, () => new THREE.SphereGeometry(0.5, detail, Math.max(4, detail / 2)))
export const stone = (detail = 0) => cached('i' + detail, () => new THREE.IcosahedronGeometry(0.5, detail))
export const hoop = (tube = 0.04, steps = 32) =>
  cached('h' + tube + 'x' + steps, () => new THREE.TorusGeometry(0.5 - tube, tube, 8, steps))
export function soft(size: V3, radius: number, steps = 2) {
  return new RoundedBoxGeometry(...size, steps, radius)
}
// Batch discards the source UVs. For rounded panels the corner normals and
// winding are constant at a given subdivision, so generate them just once
// and move each corner's centre to match the requested size.
export function roundedPanel([w, h, d]: V3, radius: number, steps: number) {
  const unit = cached('panel' + steps, () => soft([1, 1, 1], 0.125, steps))
  const { position, normal } = unit.attributes
  const p = position.array,
    n = normal.array
  const r = Math.min(w / 2, h / 2, d / 2, radius)
  const x = w / 2 - r,
    y = h / 2 - r,
    z = d / 2 - r
  const vertices = new Float32Array(p.length)
  for (let i = 0; i < p.length; i += 3) {
    vertices[i] = Math.sign(p[i]) * x + n[i] * r
    vertices[i + 1] = Math.sign(p[i + 1]) * y + n[i + 1] * r
    vertices[i + 2] = Math.sign(p[i + 2]) * z + n[i + 2] * r
  }
  return new THREE.BufferGeometry()
    .setAttribute('position', new THREE.BufferAttribute(vertices, 3))
    .setAttribute('normal', normal)
}
export function transform(at: V3, size: V3 = [1, 1, 1], rot: V3 = [0, 0, 0]) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...at),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot, 'YXZ')),
    new THREE.Vector3(...size),
  )
}
export const cube: V3 = [1, 1, 1]

// Bake transformed geometry and linear vertex colors into one draw per rig.
// Negative scale is allowed for mirrored model parts, with winding repaired.
export class Batch {
  private pos: number[] = []
  private normals: number[] = []
  private rgb: number[] = []
  get count() {
    return this.pos.length / 3
  }
  add(geometry: THREE.BufferGeometry, paint: Color, matrix: THREE.Matrix4, gradient = 0, flat = false) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry
    const color = new THREE.Color(paint)
    const normals = new THREE.Matrix3().getNormalMatrix(matrix)
    const reflected = matrix.determinant() < 0
    const vector = new THREE.Vector3(),
      n = new THREE.Vector3()
    const a = g.getAttribute('position'),
      b = g.getAttribute('normal')
    const points = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
    for (let i = 0; i < a.count; i += 3) {
      for (let j = 0; j < 3; j++)
        points[j].fromBufferAttribute(a, i + (reflected ? 2 - j : j)).applyMatrix4(matrix)
      if (flat) THREE.Triangle.getNormal(points[0], points[1], points[2], n)
      for (let j = 0; j < 3; j++) {
        vector.copy(points[j])
        if (!flat) n.fromBufferAttribute(b, i + (reflected ? 2 - j : j)).applyNormalMatrix(normals)
        const ao = 1 - gradient * (0.5 - n.y * 0.5)
        this.pos.push(vector.x, vector.y, vector.z)
        this.normals.push(n.x, n.y, n.z)
        this.rgb.push(color.r * ao, color.g * ao, color.b * ao)
      }
    }
    return this
  }
  box(color: Color, at: V3, size: V3, rotation?: V3) {
    return this.add(box(), color, transform(at, size, rotation))
  }
  cylinder(color: Color, at: V3, size: V3, steps = 12, rotation?: V3, taper = 1, flat = false) {
    return this.add(drum(steps, taper), color, transform(at, size, rotation), 0, flat)
  }
  sphere(color: Color, at: V3, size: V3, detail = 12) {
    return this.add(orb(detail), color, transform(at, size), 0.08)
  }
  mesh<M extends THREE.Material>(material: M, shadow = true) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.rgb, 3))
    g.computeBoundingSphere()
    const mesh = new THREE.Mesh(g, material)
    mesh.castShadow = mesh.receiveShadow = shadow
    return mesh
  }
}

export function texture(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  draw(ctx, w, h)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}
// Low quality relies on this contact mark alone. Fade it once the tank is
// small on screen and keep the same apparent size threshold when zoomed.
export function contactOpacity(offset: number, distance: number, zoom: number) {
  const strength = Math.max(0.1, 0.72 - 0.08 * Math.abs(offset))
  return strength * (1 - THREE.MathUtils.smoothstep(distance / zoom, 220, 520))
}
export function groundShade(w: number, d: number, intensity = 0.75) {
  const tex = texture(128, 128, (c) => {
    const shadow = c.createRadialGradient(64, 64, 11, 64, 64, 64)
    shadow.addColorStop(0, '#142037')
    shadow.addColorStop(0.5, '#1d3050b8')
    shadow.addColorStop(1, '#15203900')
    c.fillStyle = shadow
    c.fillRect(0, 0, 128, 128)
  })
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w, d),
    new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, map: tex, opacity: intensity }),
  )
  mesh.rotation.x = -Math.PI / 2
  mesh.position.y = 0.01
  return mesh
}
// During a context loss, detach GPU resources from Three's old context
// while retaining the scene graph and CPU-side geometry for the new one.
export function release(root: THREE.Object3D, resetting = false) {
  const seen = new Set<THREE.Texture | THREE.Material | THREE.BufferGeometry>()
  root.traverse((obj) => {
    if (
      obj instanceof THREE.Mesh ||
      obj instanceof THREE.Sprite ||
      obj instanceof THREE.Line ||
      obj instanceof THREE.Points
    ) {
      if (obj.customDepthMaterial) seen.add(obj.customDepthMaterial)
      if (obj.geometry && !(obj instanceof THREE.Sprite)) seen.add(obj.geometry)
      for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) {
        seen.add(mat)
        for (const texture of Object.values(mat))
          if (texture instanceof THREE.Texture && (resetting || !texture.userData.keep)) seen.add(texture)
      }
      // Wreckage skinning stores joint transforms in a GPU texture outside
      // the material. Three recreates it on the first restored draw.
      if (resetting && obj instanceof THREE.SkinnedMesh) obj.skeleton?.dispose()
      if (obj instanceof THREE.InstancedMesh) obj.dispose()
    }
    if (obj instanceof THREE.DirectionalLight) {
      obj.shadow.dispose()
      obj.shadow.map = null
    }
  })
  seen.forEach((asset) => asset.dispose())
  if (!resetting) root.removeFromParent()
}
export function daylight(scene: THREE.Scene, span: number, sun: Color, high: boolean) {
  const hemi = new THREE.HemisphereLight(0xc9e5ff, 0xe9bb83, 1.36)
  const light = new THREE.DirectionalLight(sun, 2.87)
  light.position.set(20, 45, -27)
  light.castShadow = true
  light.shadow.mapSize.setScalar(high ? 2048 : 1024)
  Object.assign(light.shadow.camera, {
    left: -span,
    right: span,
    top: span,
    bottom: -span,
    near: 0.5,
    far: span * 3 + 100,
  })
  light.shadow.camera.updateProjectionMatrix()
  light.shadow.bias = -0.00023
  light.shadow.normalBias = span * 0.0018
  light.shadow.radius = high ? 2.5 : 1.2
  scene.add(hemi, light, light.target)
  return light
}
