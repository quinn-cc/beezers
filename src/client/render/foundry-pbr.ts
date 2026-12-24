import { MathUtils } from 'three'
import type { Finish } from './foundry.js'

// Normal, roughness and metal coverage are baked once, in linear space.
// In particular a copper rivet remains metallic on a non-metallic wall,
// and corroded patches of an iron plate lose their specular response.
type Response = [roughness: number, metal: number, depth: number]
const profiles: Partial<Record<Finish, Response>> = {
  steel: [0.47, 0.73, 0.66],
  zinc: [0.47, 0.62, 0.64],
  truss: [0.83, 0, 1.07],
  brick: [0.89, 0, 1.18],
  facade: [0.87, 0, 1.21],
  deck: [0.6, 0.43, 0.46],
  concrete: [0.78, 0, 1.02],
  stripe: [0.46, 0.66, 0.82],
  timber: [0.76, 0, 0.66],
  paving: [0.72, 0, 1.1],
  pyramid: [0.32, 0, 0.76],
  dirt: [0.95, 0, 0.78],
  mesh: [0.56, 0.6, 0.4],
  barbs: [0.45, 0.73, 0.48],
}
const clamp = (n: number) => Math.max(0, Math.min(1, n))

export function foundryPbr(source: Uint8ClampedArray, w: number, h: number, kind: Finish) {
  const [baseRough, baseMetal, depth] = profiles[kind] ?? [0.84, 0, 0.7]
  const height = Math.min(h, kind === 'pyramid' ? 512 : 256)
  const step = h / height,
    width = w / step
  const heights = new Float32Array(width * height)
  const normal = new Uint8Array(heights.length * 4)
  const orm = new Uint8Array(heights.length * 4)
  const weight = 1 / (step * step)
  const hardware = kind === 'truss' || kind === 'deck' || kind === 'stripe' || kind === 'pyramid'
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let red = 0,
        green = 0,
        blue = 0
      for (let v = 0; v < step; v++) {
        for (let u = 0; u < step; u++) {
          const i = ((y * step + v) * w + x * step + u) * 4
          red += source[i]
          green += source[i + 1]
          blue += source[i + 2]
        }
      }
      const i = x + y * width
      const luma = ((red + 2 * green + blue) * weight) / 1020
      const warm = (red - blue) * weight
      // Brass is warmer than the surrounding marble and cast iron.
      const gilding = hardware ? MathUtils.smoothstep(warm, 19, 55) : 0
      const oxide = baseMetal ? MathUtils.smoothstep(warm, 9, 58) : 0
      const abrasion = clamp(0.52 - luma)
      const metal = baseMetal * (1 - oxide) * (1 - gilding) + gilding * (kind === 'pyramid' ? 0.47 : 0.76)
      const rough = baseRough + (0.49 - luma) * 0.29 + 0.38 * oxide - gilding * Math.max(0, baseRough - 0.36)
      // Veins run inside polished marble, so their height is attenuated.
      const relief =
        kind === 'pyramid'
          ? 0.11 * luma + 0.18 * gilding - 0.29 * MathUtils.smoothstep(abrasion, 0.32, 0.51)
          : 1.65 * luma + 0.06 * gilding
      heights[i] = depth * relief
      orm[i * 4 + 1] = 255 * clamp(rough)
      orm[i * 4 + 2] = 255 * clamp(metal)
      orm[i * 4 + 3] = 255
    }
  }
  // Wrapped neighbours maintain continuous lighting across tile boundaries.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const k = y * width + x
      const left = heights[y * width + ((x - 1) & (width - 1))]
      const right = heights[y * width + ((x + 1) & (width - 1))]
      const above = heights[((y - 1) & (height - 1)) * width + x]
      const below = heights[((y + 1) & (height - 1)) * width + x]
      const dx = left - right,
        dy = below - above
      const strength = 127 / Math.sqrt(1 + dx * dx + dy * dy)
      const recess = Math.max(0, (left + right + above + below) * 0.25 - heights[k])
      const i = 4 * k
      normal[i] = 128 + dx * strength
      normal[i + 1] = 128 + dy * strength
      normal[i + 2] = 128 + strength
      normal[i + 3] = 255
      orm[i] = 255 * Math.max(0.37, 1 - recess * 1.08)
      orm[i + 1] = Math.min(250, orm[i + 1] + recess * 91)
    }
  }
  return { width, height, normal, orm }
}
