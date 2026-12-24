import * as T from 'three'
import { hash } from 'node:crypto'
import { surface } from '../../src/client/render/gpu/surfaces.js'
import type { Layout } from '../../src/shared/content.js'
import type { yardMaterial } from '../../src/client/render/apocalypse-ground.js'
import { gpu } from './gpu.js'
import { assetOf, canvas } from './platform.js'

type Bytes = Uint8Array | Uint8ClampedArray
type Picture = {
  width: number
  height: number
  data?: Bytes
  getContext?: (kind: '2d') => CanvasRenderingContext2D
}
type Painted = T.Material &
  Partial<
    Pick<
      T.MeshStandardMaterial,
      | 'map'
      | 'normalMap'
      | 'normalScale'
      | 'roughnessMap'
      | 'metalnessMap'
      | 'color'
      | 'roughness'
      | 'metalness'
      | 'emissive'
      | 'emissiveMap'
      | 'emissiveIntensity'
    >
  >
export type Paint = { id: number; kind: number; map?: T.Texture | null; flags: number }
const color = (k: number) => Math.sqrt(k / 255)
function rgba(pic: Picture) {
  const { width: w, height: h } = pic
  if (pic.data && ArrayBuffer.isView(pic.data)) {
    if (pic.data.byteLength === w * h * 4 && pic.data.BYTES_PER_ELEMENT === 1) return pic.data
    throw Error('Unsupported scene texture format')
  }
  if (pic.getContext) return pic.getContext('2d').getImageData(0, 0, w, h).data
  const c = canvas.createCanvas(w, h).getContext('2d')
  c.drawImage(pic as unknown as import('@napi-rs/canvas').Image, 0, 0)
  return c.getImageData(0, 0, w, h).data
}

// Pack texture relief in the same units as the browser renderer. Only
// calculated when loading a tile. All subsequent mip levels are GPU blits.
function relief(picture: Picture, strength: number, rough: number) {
  const source = rgba(picture),
    { width: w, height: h } = picture
  const pixels = new Uint8Array(w * h * 4)
  const height = new Float32Array(w * h)
  for (let i = 0; i < height.length; i++) {
    height[i] = color(0.28 * source[i * 4] + 0.58 * source[i * 4 + 1] + 0.14 * source[i * 4 + 2])
  }
  const byte = (n: number) => Math.max(0, Math.min(255, Math.round(n * 255)))
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        k = 4 * i
      const l = height[x ? i - 1 : i],
        r = height[x + 1 < w ? i + 1 : i]
      const top = height[y ? i - w : i],
        bottom = height[y + 1 < h ? i + w : i]
      const dark = (l + r + top + bottom) * 0.25 - height[i]
      pixels[k] = byte(0.5 + (l - r) * strength)
      pixels[k + 1] = byte(0.5 + (bottom - top) * strength)
      pixels[k + 2] = byte(rough + dark * 2.7 + 0.25 * (0.63 - height[i]))
      pixels[k + 3] = byte(1 - Math.max(0, dark) * 4.9)
    }
  return gpu.texture(pixels, w, h, 2 | 8 | 16)
}

export class Materials {
  private white = gpu.texture(new Uint8Array([255, 255, 255, 255]), 1, 1, 0)
  private flat = gpu.texture(new Uint8Array([128, 128, 224, 255]), 1, 1, 0)
  private textures = new WeakMap<T.Texture, number>()
  private common = new Map<string, number>()
  private descriptors = new Map<string, number>()
  private seen = new WeakMap<T.Material, Paint>()
  private details = new WeakMap<T.Texture, number>()
  constructor(private map: Layout) {}
  texture(tex?: T.Texture | null, fallback = this.white) {
    if (!tex?.image) return fallback
    const prev = this.textures.get(tex)
    if (prev !== undefined) return prev
    const image = tex.image as Picture
    if (!image.width || !image.height) return fallback
    const data = rgba(image)
    const flags =
      Number(tex.colorSpace === T.SRGBColorSpace) +
      (tex.flipY ? 2 : 0) +
      (tex.wrapS === T.RepeatWrapping ? 4 : tex.wrapS === T.MirroredRepeatWrapping ? 8 : 0) +
      (tex.generateMipmaps || tex.anisotropy > 1 ? 16 : 0) +
      (tex.wrapT === T.ClampToEdgeWrapping ? 32 : 0)
    // New tanks can share identically painted signs, badges and fabric.
    const key =
      data.byteLength < 4194305 ? [image.width, image.height, flags, hash('sha256', data)].join(':') : ''
    const prior = key ? this.common.get(key) : undefined
    const index = prior ?? gpu.texture(data, image.width, image.height, flags)
    if (key) this.common.set(key, index)
    this.textures.set(tex, index)
    return index
  }
  private relief(tex: T.Texture, stone: boolean) {
    let id = this.details.get(tex)
    if (id === undefined) {
      id = relief(tex.image as Picture, stone ? 2.36 : 1.32, stone ? 0.64 : 0.86)
      this.details.set(tex, id)
    }
    return id
  }
  get(o: T.Mesh, mat: Painted): Paint {
    const last = this.seen.get(mat)
    if (last && last.map === mat.map) return last
    const ids = new Uint32Array([
      this.texture(mat.map),
      this.texture(mat.normalMap, this.flat),
      this.texture(mat.roughnessMap ?? mat.metalnessMap),
      this.white,
      this.white,
    ])
    let kind = mat instanceof T.MeshBasicMaterial ? 1 : 0
    if (mat.name === 'Apocalypse courtyard') {
      kind = 2
      const yard = mat as ReturnType<typeof yardMaterial>
      ids[1] = this.texture(yard.earth)
      ids[2] = this.texture(yard.brick)
      ids[3] = this.texture(yard.stone)
      ids[4] = this.texture(yard.detail, this.flat)
    } else if (mat.name === 'Terrain') {
      kind = 2
      const tag = this.map.style.biome
      const stone = surface('courtyard')
      const grass = surface(tag === 'alpine' ? 'snow' : tag === 'mesa' ? 'grit' : 'meadow')
      ids[1] = this.texture(stone)
      ids[2] = this.texture(grass)
      ids[3] = this.relief(stone, true)
      ids[4] = this.relief(grass, false)
    } else if (mat.name === 'Hand-set glass') kind = 3
    else if (
      mat.map?.image &&
      ['/art/courtyard.webp', '/art/limestone.webp'].includes(assetOf(mat.map.image as object) ?? '')
    ) {
      kind = 4
      ids[1] = this.relief(mat.map, true)
    } else if (o.name === 'Shot light') kind = 5
    else if (o.name === 'Prismatic crossings') kind = 6
    else if (o.geometry.hasAttribute('crest')) kind = 7
    else if (mat.name === 'Linked gateway') kind = 21
    else if (mat.name === 'Silvered lancets') kind = 22
    else if (mat.name === 'Phantom hull') kind = 1
    else if (mat.name === 'Liquid metal') kind = 8
    else if (o.name === 'Jet and muzzle light') kind = 18
    else if (o.name === 'Dimensional apertures') kind = 19
    else if (o.name === 'Bank spray') kind = 20
    else if (o.name === 'Shield deflections') kind = 23
    else if (o.name === 'Beam rays') kind = 9
    else if (o.name === 'Cooling sparks') kind = 10
    else if (o.name === 'Pickup and jump signals') kind = 11
    else if (o.name === 'Track impressions') kind = 12
    else if (o.name === 'Fire sheets' && mat instanceof T.ShaderMaterial) {
      kind = 13
      ids[0] = this.texture(mat.uniforms.swirl.value)
    } else if (o.name === 'Smoke') kind = 14
    else if (mat.name === 'Incandescent shell') kind = 15
    else if (mat.name === 'Ash particles') kind = 16
    else if (mat.name.startsWith('Drifting ') && mat instanceof T.ShaderMaterial) {
      kind = 17
      ids[0] = this.texture(mat.uniforms.roofs.value)
    } else if (mat instanceof T.ShaderMaterial) kind = -1
    const flags =
      (mat.transparent ? 1 : 0) |
      (mat.blending === T.AdditiveBlending ? 2 : 0) |
      (mat.side === T.DoubleSide ? 8 : 0) |
      // Bits 9 through 12 are reserved for portal visibility.
      (mat.map?.userData.flagCode ? 8192 : 0) |
      (mat.map && mat.emissiveMap === mat.map ? 16384 : 0) |
      (mat.name === 'Apocalypse courtyard' ? 32768 : 0) |
      (mat.name === 'Phantom hull' ? 65536 : 0)
    const key = ids.join('/')
    let id = this.descriptors.get(key)
    if (id === undefined) {
      id = gpu.material(ids)
      this.descriptors.set(key, id)
    }
    const out = { id, kind, map: mat.map, flags }
    this.seen.set(mat, out)
    return out
  }
}
export function fillMaterial(out: Float32Array, k: number, mat: Painted, kind: number) {
  const color = mat.color,
    e = mat.emissive,
    energy = mat.emissiveIntensity ?? 0
  out[k] = color?.r ?? 1
  out[k + 1] = color?.g ?? 1
  out[k + 2] = color?.b ?? 1
  out[k + 3] = mat.opacity
  out[k + 4] = (e?.r ?? 0) * energy
  out[k + 5] = (e?.g ?? 0) * energy
  out[k + 6] = (e?.b ?? 0) * energy
  out[k + 7] = mat.normalScale?.x ?? (kind === 4 ? 1 : 0)
  out[k + 8] = mat.roughness ?? 0.87
  out[k + 9] = mat.metalness ?? 0
  out[k + 10] = mat.alphaTest
  out[k + 11] = kind
  out[k + 12] = mat.map?.repeat.x ?? 1
  out[k + 13] = mat.map?.repeat.y ?? 1
  out[k + 14] = mat.map?.offset.x ?? 0
  out[k + 15] = mat.map?.offset.y ?? 0
  if (!(mat instanceof T.ShaderMaterial)) return
  const u = mat.uniforms
  if (mat.name === 'Phantom hull') {
    u.uTeam.value.toArray(out, k)
    u.uPhase.value.toArray(out, k + 4)
  } else if (kind === 21) {
    u.uTint.value.toArray(out, k)
    u.uGate.value.toArray(out, k + 4)
  } else if (kind === 8) {
    u.thermal.value.toArray(out, k)
    u.sheet.value.toArray(out, k + 4)
  } else if (kind === 20) out[k + 4] = u.uSprayTime.value
  else if (kind === 10 || kind === 11) out[k + 4] = (u.seconds ?? u.clock).value
  else if (kind === 12) {
    u.soil.value.toArray(out, k)
    out[k + 4] = u.seconds.value
    out[k + 5] = u.written.value
  } else if (kind === 15 || kind === 16) {
    u.push.value.toArray(out, k)
    out[k + 4] = u.seconds.value
    out[k + 5] = u.energy.value
  } else if (kind === 17) {
    out[k + 4] = u.time.value
    out[k + 5] = u.lens.value
    out[k + 6] = mat.defines.PETAL ? 2 : mat.defines.SNOW ? 1 : 0
  }
}
