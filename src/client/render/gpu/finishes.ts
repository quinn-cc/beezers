import * as THREE from 'three'
import { clamp, randomSeed, TAU } from '../../../shared/geometry.js'
import type { Batch } from '../shapes.js'
import { exportRoughness, outputMaterial } from './surfaces.js'

export type Finish = 'sandstone' | 'bronze' | 'oak' | 'wool' | 'pane' | 'leaves'
const span: Record<Finish, number> = {
  sandstone: 2.26,
  bronze: 1.17,
  oak: 1.85,
  wool: 0.73,
  pane: 1.71,
  leaves: 1.1,
}
type Swatch = Record<'pigment' | 'normal' | 'orm', THREE.DataTexture>
const cache = new Map<Finish, Swatch>()

// Periodic value noise, shared by the surface maps and the running gear.
export function grainField(n: number, seed: number) {
  const random = randomSeed(seed)
  const hash = Float32Array.from({ length: n * n }, () => random() - 0.5)
  function sample(a: number, b: number, count: number) {
    const i = Math.floor(a),
      j = Math.floor(b),
      mask = count - 1
    let s = a - i,
      t = b - j
    s *= s * (3 - 2 * s)
    t *= t * (3 - 2 * t)
    const x = i & mask,
      y = (j & mask) * n,
      bx = (i + 1) & mask,
      by = ((j + 1) & mask) * n
    return (
      (hash[x + y] * (1 - s) + hash[bx + y] * s) * (1 - t) + (hash[x + by] * (1 - s) + hash[bx + by] * s) * t
    )
  }
  return { hash, sample }
}

// Generate periodic microrelief, albedo and an ORM pack together. Recesses
// gather dust and raise roughness. Projected areas use the same scale across
// differently sized buildings; painted crests keep their own UVs.
export function swatch(kind: Finish): Swatch {
  const old = cache.get(kind)
  if (old) return old
  const n = 256
  const source = new Float32Array(n * n)
  const pigment = new Uint8Array(n * n * 4),
    normal = new Uint8Array(n * n * 4),
    orm = new Uint8Array(n * n * 4)
  const { hash, sample } = grainField(n, 8233)
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = y * n + x,
        u = x / n,
        v = y / n
      const a = sample(u * 8, v * 8, 8),
        b = sample(u * 32, v * 32, 32),
        grain = hash[i]
      const coarse = a + 0.49 * b + 0.26 * sample(128 * u, 128 * v, 128)
      let light = 243,
        height = 0,
        rough = 0.78,
        metal = 0,
        occlusion = 1
      let warm = 0
      switch (kind) {
        case 'sandstone': {
          const cavity = Math.max(0, -0.38 - coarse - grain * 0.24)
          height = 0.42 * coarse + grain * 0.185 - 1.5 * cavity
          light = 236 + 27 * coarse + grain * 12 - 72 * cavity
          warm = 8 - 9 * b
          rough = 0.68 + 0.18 * grain - 0.14 * coarse + 0.31 * cavity
          occlusion = 1 - 0.94 * cavity
          break
        }
        case 'bronze': {
          const score = sample(u * 4, v * 128, 128)
          const patina = Math.max(0, Math.abs(coarse) - 0.23)
          height = 0.12 * b + 0.13 * score + 0.085 * grain
          light = 249 + score * 17 - patina * 74
          warm = 5 - 38 * patina
          rough = 0.321 + 0.114 * grain + 0.53 * patina + score * 0.087
          occlusion = 0.98 - 0.23 * patina
          metal = 0.91 - 0.5 * patina
          break
        }
        case 'oak': {
          const ring =
            u * 44 + 0.68 * Math.sin(v * TAU + u * TAU * 3) + 1.24 * sample(u * 24, v * 4, 4) + a * 0.52
          const grainLine = 0.5 + 0.5 * Math.cos(TAU * ring)
          const pore = Math.pow(grainLine, 6),
            rd = sample(u * 128, v * 12, 128)
          height = rd * 0.21 + grain * 0.104 + 0.093 * grainLine - 0.32 * pore
          light = 236 + 31 * coarse - 39 * pore + 24 * rd + grain * 8
          warm = 18 - 13 * a + 10 * pore
          rough = 0.48 + grain * 0.094 + 0.23 * pore
          occlusion = 0.99 - 0.21 * pore
          break
        }
        case 'wool': {
          const weft = Math.cos((x * TAU) / 4),
            warp = Math.sin((y * TAU) / 4)
          const cross = Math.sin(((x + y) * TAU) / 12)
          height = 0.23 * weft + 0.27 * warp + 0.13 * cross + 0.14 * grain
          light = 230 + 20 * height + 28 * grain + 17 * coarse
          rough = 0.8 + grain * 0.15 - 0.1 * height
          occlusion = 0.94 + 0.09 * height
          break
        }
        case 'pane': {
          const streak = sample(128 * u, 4 * v, 128)
          const stain = Math.max(0, -a - 0.18 + 0.22 * grain)
          height = 0.13 * a + 0.019 * b + 0.006 * grain + 0.008 * streak
          light = 253 - 38 * stain + 3 * streak
          rough = 0.109 + 0.04 * b + 0.21 * stain + grain * 0.026
          break
        }
        case 'leaves': {
          const rib = Math.cos((u * 0.25 + v) * TAU * 24)
          height = 0.14 * grain + 0.26 * coarse + 0.083 * rib
          light = 229 + 35 * coarse + 21 * grain + 11 * rib
          rough = 0.59 + coarse * 0.23 + grain * 0.16
          occlusion = 0.93 + 0.13 * height
        }
      }
      source[i] = height
      pigment[4 * i] = clamp(light, 0, 255)
      pigment[4 * i + 1] = clamp(light - warm * 0.36, 0, 255)
      pigment[4 * i + 2] = clamp(light - warm, 0, 255)
      pigment[4 * i + 3] = 255
      orm[4 * i] = 255 * clamp(occlusion, 0.24, 1)
      orm[4 * i + 1] = 255 * clamp(rough, 0.065, 0.995)
      orm[4 * i + 2] = 255 * clamp(metal, 0, 1)
      orm[4 * i + 3] = 255
    }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = x + y * n
      const dx = source[((x + 255) & 255) + n * y] - source[((x + 1) & 255) + n * y]
      const dy = source[x + n * ((y + 255) & 255)] - source[x + n * ((y + 1) & 255)]
      const strength = 127 / Math.hypot(dx, dy, 1)
      normal[i * 4] = 128 + dx * strength
      normal[i * 4 + 1] = 128 + dy * strength
      normal[i * 4 + 2] = 128 + strength
      normal[i * 4 + 3] = 255
    }
  function pack(bytes: Uint8Array, label: string, srgb = false) {
    const texture = new THREE.DataTexture(bytes, n, n)
    if (srgb) texture.colorSpace = THREE.SRGBColorSpace
    texture.name = kind + ' · ' + label
    texture.userData.keep = true
    texture.generateMipmaps = true
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping
    texture.minFilter = THREE.LinearMipmapLinearFilter
    texture.magFilter = THREE.LinearFilter
    texture.anisotropy = 4
    texture.needsUpdate = true
    return texture
  }
  const result = {
    pigment: pack(pigment, 'pigment', true),
    normal: pack(normal, 'microrelief'),
    orm: pack(orm, 'occlusion, roughness and metalness'),
  }
  cache.set(kind, result)
  return result
}

export function roughness<T extends THREE.MeshStandardMaterial>(mat: T) {
  const prev = mat.onBeforeCompile
  mat.onBeforeCompile = function (shader, renderer) {
    prev.call(this, shader, renderer)
    shader.uniforms.uSurfaceAlpha = exportRoughness
    shader.fragmentShader =
      'uniform bool uSurfaceAlpha;\n' +
      shader.fragmentShader.replace('#include <dithering_fragment>', outputMaterial)
  }
  return mat
}
export function material(kind: Finish, params: THREE.MeshStandardMaterialParameters = {}) {
  const { pigment, normal, orm } = swatch(kind)
  const scale = kind === 'leaves' ? 0.37 : kind === 'oak' ? 0.56 : kind === 'pane' ? 0.83 : 0.73
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: pigment,
    roughness: 1,
    metalness: 1,
    metalnessMap: orm,
    aoMap: orm,
    roughnessMap: orm,
    normalMap: normal,
    normalScale: new THREE.Vector2(scale, scale),
    ...params,
  })
  mat.name = kind
  return roughness(mat)
}

// Flat projection is per triangle, never per vertex. UVs still meet along
// the two triangles of a planar face.
export function projected(geometry: THREE.BufferGeometry, kind: Finish, period = span[kind]) {
  const { position: p, normal: n } = geometry.attributes
  const uv = new Float32Array(p.count * 2)
  for (let i = 0; i < p.count; i += 3) {
    const a = Math.abs(n.getX(i)),
      b = Math.abs(n.getY(i)),
      c = Math.abs(n.getZ(i))
    const side = a > c && a > b,
      top = b >= a && b >= c
    for (let j = i; j < i + 3; j++) {
      uv[j * 2] = (side ? p.getZ(j) : p.getX(j)) / period
      uv[j * 2 + 1] = (top ? p.getZ(j) : p.getY(j)) / period
    }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  return geometry
}
export function hardware(batch: Batch, kind: Finish, low = false, shadow = true) {
  const mesh = batch.mesh(
    low ? new THREE.MeshLambertMaterial({ vertexColors: true }) : material(kind),
    shadow,
  )
  if (!low) projected(mesh.geometry, kind)
  return mesh
}
