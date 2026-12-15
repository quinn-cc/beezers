import type { Layout, Wetland } from './content.js'

// The server, prediction and both renderers sample the same continuous
// footprint. Heights remain visual so a ford can never launch the vehicle.
export interface Bed {
  water: number
  mud: number
}
class Reach {
  readonly x: number
  readonly z: number
  readonly dx: number
  readonly dz: number
  readonly inverse: number
  readonly radius: number
  readonly bank: number
  readonly variation: number
  readonly minX: number
  readonly maxX: number
  readonly minZ: number
  readonly maxZ: number
  readonly material: keyof Bed
  constructor(w: Wetland, i: number) {
    const [x, z] = w.path[Math.max(i - 1, 0)],
      [b, c] = w.path[i]
    this.x = x
    this.z = z
    this.dx = b - x
    this.dz = c - z
    this.inverse = 1 / (this.dx * this.dx + this.dz * this.dz || 1)
    this.radius = w.width * 0.5
    this.bank = Math.min(this.radius * 0.8, w.bank)
    this.variation = Math.min(this.radius * 0.27, this.bank * 0.65) * w.variation
    this.material = w.kind
    const r = this.radius + this.variation
    this.minX = Math.min(x, b) - r
    this.minZ = Math.min(z, c) - r
    this.maxX = Math.max(x, b) + r
    this.maxZ = Math.max(z, c) + r
  }
  sample(x: number, z: number) {
    if (x < this.minX || x > this.maxX || z < this.minZ || z > this.maxZ) return 0
    const a = x - this.x,
      b = z - this.z
    const t = Math.max(0, Math.min(1, (a * this.dx + b * this.dz) * this.inverse))
    const dx = a - t * this.dx,
      dz = b - t * this.dz
    let depth = this.radius - Math.sqrt(dx * dx + dz * dz)
    if (depth <= -this.variation) return 0
    if (depth >= this.bank + this.variation) return 1
    // Apply only at the edge. Multiple reaches share a world-space wave
    // so joining a curve or changing a path's direction never leaves a seam.
    depth +=
      this.variation *
      (0.43 * Math.sin(0.31 * x + 0.15 * z) +
        0.32 * Math.sin(-0.19 * x + 0.42 * z) +
        0.16 * Math.cos(0.93 * x - 0.37 * z) +
        0.09 * Math.sin(1.58 * z + 0.82 * x))
    const u = Math.min(1, Math.max(0, depth / this.bank))
    return u * u * (3 - 2 * u)
  }
}
const streams = new WeakMap<Wetland[], Reach[]>()
function channels(data: Wetland[]) {
  let parts = streams.get(data)
  if (!parts) {
    parts = []
    for (const w of data) {
      for (let i = w.path.length === 1 ? 0 : 1; i < w.path.length; i++) parts.push(new Reach(w, i))
    }
    streams.set(data, parts)
  }
  return parts
}

export function bedAt(map: Layout, x: number, z: number, out: Bed = { water: 0, mud: 0 }) {
  out.water = 0
  out.mud = 0
  if (map.wetlands)
    for (const strip of channels(map.wetlands)) {
      const key = strip.material
      if (out[key] < 1) out[key] = Math.max(out[key], strip.sample(x, z))
    }
  return out
}
const temp: Bed = { water: 0, mud: 0 }
export function resistance(map: Layout, x: number, z: number) {
  if (!map.wetlands?.length) return 0
  const { water, mud } = bedAt(map, x, z, temp)
  // Silt on a flooded bank has less grip than the river bed.
  return 0.105 * water + 0.235 * mud * (1 - water)
}

export function waterline({ water }: Bed) {
  return 0.225 * water
}

// Attach two unpremultiplied channels to the road & contact mask. Compute
// only the clipped rectangle of each reach, irrespective of map resolution.
export function writeWetlands(map: Layout, pixels: Uint8Array, n: number) {
  if (!map.wetlands?.length) return
  const [w, h] = map.size
  const dx = w / n,
    dz = h / n
  for (let i = 2; i < pixels.length; i += 4) pixels[i] = pixels[i + 1] = 0
  for (const s of channels(map.wetlands)) {
    const x0 = Math.max(0, Math.floor(s.minX / dx + n * 0.5)),
      x1 = Math.min(n, Math.ceil(s.maxX / dx + n * 0.5))
    const z0 = Math.max(0, Math.floor(s.minZ / dz + n * 0.5)),
      z1 = Math.min(n, Math.ceil(s.maxZ / dz + n * 0.5))
    const lane = s.material === 'water' ? 2 : 3
    for (let j = z0; j < z1; j++) {
      const z = (j + 0.5) * dz - h * 0.5
      let k = (j * n + x0) * 4 + lane
      for (let i = x0; i < x1; i++, k += 4) {
        if (pixels[k] === 255) continue
        const value = s.sample((i + 0.5) * dx - w * 0.5, z)
        pixels[k] = Math.max(pixels[k], Math.round(255 * value))
      }
    }
  }
}
