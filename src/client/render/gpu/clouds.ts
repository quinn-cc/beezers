import * as THREE from 'three'
import { randomSeed } from '../../../shared/geometry.js'

// Tileable, multi-octave cloud transmission. A single 256 KiB channel lets
// ground shadows and light shafts sample the same gaps at different heights.
export function cloudCover() {
  const size = 512
  const rng = randomSeed(421773)
  const field = new Float32Array(size * size)
  for (let grid = 8; grid <= 256; grid *= 2) {
    const noise = Float32Array.from({ length: grid * grid }, () => rng() - 0.5)
    const weight = 0.55 * Math.pow(8 / grid, 0.44)
    const step = grid / size
    const smooth = (t: number) => t * t * (3 - 2 * t)
    for (let y = 0; y < size; y++) {
      const j = Math.floor(y * step),
        b = smooth(y * step - j)
      const r0 = grid * j,
        r1 = grid * ((j + 1) % grid)
      for (let x = 0; x < size; x++) {
        const i = Math.floor(x * step),
          a = smooth(x * step - i),
          next = (i + 1) % grid
        const p = noise[r0 + i] * (1 - a) + noise[r0 + next] * a
        const q = noise[r1 + i] * (1 - a) + noise[r1 + next] * a
        field[y * size + x] += weight * (p * (1 - b) + q * b)
      }
    }
  }
  const bytes = Uint8Array.from(field, (x) => Math.min(255, Math.max(0, 127.5 + x * 392)))
  const tex = new THREE.DataTexture(bytes, size, size, THREE.RedFormat)
  tex.name = 'High cloud transmission'
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.generateMipmaps = true
  tex.needsUpdate = true
  return tex
}
