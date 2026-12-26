import * as THREE from 'three'
import { clamp, randomSeed } from '../../../shared/geometry.js'

// Fading a translucent puff does not make its pixels cheaper. Bound each
// camera-facing quad to half the viewport height, even at the near plane.
// Both Vulkan and WebGL use the original width for the proximity fade.
export const smokeSheet = `
  vec4 mvPosition=modelViewMatrix*vec4(instanceMatrix[3].xyz,1.);
  float angle=instanceMatrix[2].z;
  float c=cos(angle),s=sin(angle);
  float size=instanceMatrix[0].x;
  float depth=-mvPosition.z;
  float width=min(size,max(0.,depth)/abs(projectionMatrix[1][1]));
  mvPosition.xy+=mat2(c,s,-s,c)*position.xy*width;
  float proximity=smoothstep(.18,max(.58,size*.51),depth);
  float density=(1.-smoothstep(.12,1.,instanceMatrix[1].y))*proximity*instanceMatrix[3].w;
  gl_Position=density<.01 ? vec4(2.,2.,2.,1.) : projectionMatrix*mvPosition;
`

// Generate one tileable 3D texture in the game's own palette. RBA store
// independent noise, G the distance to a jittered lattice. Repeated samples
// can carve out the rolled edge of smoke without searching 27 cells per step.
let cached: THREE.Data3DTexture | undefined
export function combustion() {
  if (cached) return cached
  const n = 64,
    cells = 8
  const data = new Uint8Array(n ** 3 * 4)
  const rng = randomSeed(38591)
  const centers = Float32Array.from({ length: cells ** 3 * 3 }, () => 0.09 + 0.82 * rng())
  for (let z = 0; z < n; z++)
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const i = x + n * (y + z * n)
        data[i * 4] = rng() * 256
        data[i * 4 + 2] = rng() * 256
        data[i * 4 + 3] = rng() * 256
        const a = x / 8,
          b = y / 8,
          c = z / 8
        const ia = a | 0,
          ib = b | 0,
          ic = c | 0
        let closest = 2
        for (let az = ic - 1; az <= ic + 1; az++)
          for (let ay = ib - 1; ay <= ib + 1; ay++) {
            const line = 8 * ((ay & 7) + 8 * (az & 7))
            for (let ax = ia - 1; ax <= ia + 1; ax++) {
              const k = 3 * (line + (ax & 7))
              const dx = ax + centers[k] - a,
                dy = ay + centers[k + 1] - b,
                dz = az + centers[k + 2] - c
              closest = Math.min(closest, dx * dx + dy * dy + dz * dz)
            }
          }
        data[i * 4 + 1] = 255 * Math.max(0, 1 - Math.sqrt(closest))
      }
  const tex = new THREE.Data3DTexture(data, n, n, n)
  tex.name = 'Combustion · cellular and lattice noise'
  tex.format = THREE.RGBAFormat
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping
  tex.minFilter = tex.magFilter = THREE.LinearFilter
  tex.needsUpdate = true
  cached = tex
  return tex
}

// Detailed, soft-edged puffs for debris tails, guided trails and the
// less expensive renderer. Density also determines local self-shadowing.
let soot: THREE.DataTexture | undefined
export function smokeMap() {
  if (soot) return soot
  const size = 192
  const density = new Float32Array(size * size)
  const bytes = new Uint8Array(size * size * 4)
  const next = randomSeed(11335)
  const samples = Float32Array.from({ length: 16384 }, () => next() - 0.5)
  const curve = (t: number) => t * t * (3 - 2 * t)
  const noise = (x: number, y: number) => {
    const i = Math.floor(x),
      j = Math.floor(y),
      u = curve(x - i),
      v = curve(y - j)
    return (
      (1 - v) *
        ((1 - u) * samples[(i & 127) + 128 * (j & 127)] + u * samples[((i + 1) & 127) + 128 * (j & 127)]) +
      v *
        ((1 - u) * samples[(i & 127) + 128 * ((j + 1) & 127)] +
          u * samples[((i + 1) & 127) + 128 * ((j + 1) & 127)])
    )
  }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = ((x + 0.5) * 2) / size - 1,
        v = ((y + 0.5) * 2) / size - 1,
        r = Math.hypot(u, v)
      const curl = noise(u * 2 + 1.14, v * 2 + 3.03)
      let a = u * 3.73 + curl * 0.87,
        b = v * 3.2 + curl,
        n = 0,
        w = 0.66
      for (let i = 0; i < 6; i++) {
        n += w * noise(a, b)
        const ax = a * 1.73 + b * 1.04
        b = b * 1.73 - a * 1.04
        a = ax
        w *= 0.555
      }
      const falloff = curve(clamp((1 - r) * 2.82, 0, 1))
      density[x + y * size] = curve(clamp((0.76 - r) * 1.13 + n + 0.13, 0, 1)) * falloff
    }
  for (let i = 0; i < density.length; i++) {
    const shade = density[i - 5 - size * 5] ?? 0
    const light = clamp(0.85 + 0.92 * (density[i] - shade) - 0.26 * density[i], 0.37, 1)
    bytes.set([255 * light, 255 * light, 255 * light, 241 * density[i]], 4 * i)
  }
  const tex = new THREE.DataTexture(bytes, size, size)
  tex.name = 'Advected smoke'
  tex.generateMipmaps = true
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.userData.keep = true
  tex.needsUpdate = true
  return (soot = tex)
}
