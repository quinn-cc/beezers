import type * as THREE from 'three'
import type { Prefs } from '../../profile.js'

export type GraphicsPreferences = Pick<
  Prefs,
  | 'quality'
  | 'tracing'
  | 'antialias'
  | 'raymarchedFire'
  | 'bloom'
  | 'shafts'
  | 'ambient'
  | 'lights'
  | 'reduced'
>
export interface Adapter {
  name: string
  software: boolean
  discrete: boolean
  hdr: boolean
  tracing: boolean
  samples: number
  colorSamples: number
  pressure: number
  // Browser-only hints. Vulkan has its own workload measurements.
  limited?: boolean
  sceneScale?: number
  // A backend without procedural smoke can defer the volume path until its atlas is resident.
  volumeReady?: boolean
  maxTexture: number
}
const devices = new WeakMap<THREE.WebGLRenderer, Adapter>()
export function limitedWebGL(name: string, hdr: boolean, maxTexture: number) {
  return (
    !hdr ||
    maxTexture < 8192 ||
    /Intel.*(?:U?HD Graphics|HD \d{3,4}|Iris.*(?:5[0-9]{2}|6[0-9]{2}))|Adreno(?: \(TM\))? [345]\d\d|Mali-(?:T\d|G[35]\d)/i.test(
      name,
    )
  )
}
export function device(renderer: THREE.WebGLRenderer): Adapter {
  const previous = devices.get(renderer)
  if (previous) return previous
  const gl = renderer.getContext() as WebGL2RenderingContext
  const debug = gl.getExtension('WEBGL_debug_renderer_info')
  const name = String(gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER))
  const software = /swiftshader|llvmpipe|softpipe|lavapipe|software rasterizer|basic render driver/i.test(
    name,
  )
  const discrete =
    /GeForce (RTX|GTX 1[06])|Radeon (RX|Pro)|AMD.*RX |Apple M[1-9]|Intel.*Arc\b|Quadro RTX/i.test(name)
  const hdr = !software && renderer.extensions.has('EXT_color_buffer_float')
  const maxTexture = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE))
  const tracing =
    hdr &&
    maxTexture >= 4096 &&
    gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) >= 16 &&
    (gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)?.precision ?? 0) >= 23
  const depths: Int32Array = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, gl.SAMPLES)
  const samplesFor = (format: number) => {
    const counts: Int32Array = gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES)
    return [4, 2].find((n) => counts?.includes(n) && depths?.includes(n)) ?? 0
  }
  const samples = hdr ? samplesFor(gl.RGBA16F) : 0
  const colorSamples = software ? 0 : samplesFor(gl.RGBA8)
  const info = {
    pressure: 0,
    name,
    software,
    discrete,
    hdr,
    tracing,
    samples,
    colorSamples,
    maxTexture,
    limited: limitedWebGL(name, hdr, maxTexture),
  }
  devices.set(renderer, info)
  return info
}
export function refreshDevice(renderer: THREE.WebGLRenderer) {
  const adapter = devices.get(renderer)
  devices.delete(renderer)
  if (adapter) {
    Object.assign(adapter, device(renderer))
    devices.set(renderer, adapter)
  }
}
// Always present at display density. Low can render the 3D scene into a
// smaller intermediate texture without changing UI or instrument pixels.
export function displayRatio(
  width: number,
  height: number,
  density: number,
  quality: Prefs['quality'],
  maxTexture: number,
) {
  const minimum = quality === 'ultra' ? 1.42 : quality === 'high' ? 1.15 : 1
  return Math.min(maxTexture / Math.max(width, height), Math.max(density, minimum))
}

// Events can arrive between frames. Select the same effects at spawn and
// draw time, including when Auto falls back to Low.
export function effectPlan(gpu: Adapter, prefs: GraphicsPreferences) {
  const low =
    prefs.quality === 'low' ||
    (prefs.quality === 'auto' &&
      (gpu.software || gpu.pressure >= 4 || (!!gpu.limited && (!gpu.tracing || prefs.tracing !== 'on'))))
  return {
    low,
    volumes: !low && gpu.volumeReady !== false && prefs.raymarchedFire,
    sparseParticles: low || prefs.reduced,
    softFlash: prefs.reduced,
  }
}
export type EffectPlan = ReturnType<typeof effectPlan>

export function renderPlan(gpu: Adapter, prefs: GraphicsPreferences) {
  const { quality } = prefs
  const pressure = quality === 'auto' && !gpu.software ? gpu.pressure : 0
  const effects = effectPlan(gpu, prefs)
  const { low } = effects
  const sceneScale = low ? (gpu.sceneScale ?? 1) : 1
  const hdr = !low && gpu.hdr
  const medium = quality === 'medium'
  const ultra = quality === 'ultra'
  const high = ultra || quality === 'high' || (!low && pressure < 3 && quality === 'auto' && gpu.discrete)
  const tracing =
    hdr &&
    gpu.tracing &&
    (prefs.tracing === 'on' ||
      (prefs.tracing === 'auto' && !medium && pressure < 2 && (gpu.discrete || ultra)))
  const multi = prefs.antialias === 'msaa' || (prefs.antialias === 'auto' && !medium && !low && pressure < 2)
  const samples = multi ? (hdr ? gpu.samples : gpu.colorSamples) : 0
  const fxaa =
    !samples &&
    (prefs.antialias === 'fxaa' ||
      prefs.antialias === 'msaa' ||
      (prefs.antialias === 'auto' && !gpu.software && sceneScale === 1))
  return {
    high,
    ultra,
    sceneScale,
    hdr,
    tracing,
    rayReach: ultra ? 155 : high ? 119 : 92,
    diffuseReach: ultra ? 72 : high ? 54 : 43,
    specularRays: ultra ? 3 : 1,
    diffuseRays: ultra ? 2 : 1,
    shadowSize: Math.min(gpu.maxTexture, high && pressure < 2 ? 4096 : 2048),
    colorSamples: hdr ? 0 : samples,
    samples: hdr ? samples : 0,
    fxaa,
    aaLabel: samples ? samples + '× MSAA' : fxaa ? 'FXAA' : 'Off',
    bloom: hdr && prefs.bloom,
    shafts: hdr && prefs.shafts && pressure === 0,
    ambient: hdr && prefs.ambient,
    lights: !low && prefs.lights,
    ...effects,
    prelight: effects.volumes && hdr && high && !prefs.reduced,
  }
}
export type RenderPlan = ReturnType<typeof renderPlan>
// Web browsers report animation intervals. The desktop also reports actual
// render work, excluding intentional waits for the display or frame cap.
// Both use elapsed time for warmup and stability windows.
export class FrameBudget {
  private elapsed = 0
  private cost = 0
  private frames = 0
  private late = 0
  private warm = 1600
  private good = 0
  private cooldown = 0
  reset() {
    this.elapsed = this.cost = this.frames = this.late = this.good = this.cooldown = 0
    this.warm = 1600
  }
  sample(dt: number, gpu: Adapter, prefs: GraphicsPreferences, workMs = dt) {
    if (prefs.quality !== 'auto' || gpu.software) {
      const changed = gpu.pressure !== 0
      if (changed || this.warm !== 1600) this.reset()
      gpu.pressure = 0
      return changed
    }
    if (!(dt > 0 && dt <= 750) || !Number.isFinite(workMs) || workMs < 0) return false
    if (this.warm > 0) {
      this.warm -= Math.min(dt, 100)
      return false
    }
    this.frames++
    this.elapsed += Math.min(160, dt)
    this.cost += Math.min(160, workMs)
    if (workMs > 23) this.late++
    if (this.elapsed < 1790 || this.frames < 12) return false
    const average = this.cost / this.frames
    const late = this.late / this.frames
    this.elapsed = this.cost = this.frames = this.late = 0
    this.cooldown = Math.max(0, this.cooldown - 1)
    this.good = average < 17.9 && late < 0.032 ? this.good + 1 : 0
    let next = gpu.pressure
    if (late > 0.255 && average > 21.6) {
      // A 30 Hz display by itself shouldn't force the basic renderer.
      const max = average > 48 && prefs.tracing !== 'on' ? 4 : average > 35 ? 3 : 2
      if (next < max) next = Math.min(max, next + (average > 68 ? 2 : 1))
    } else if (this.good >= 6 && !this.cooldown && next > 0 && next < 4) {
      next--
    }
    if (next === gpu.pressure) return false
    // Leave a generous interval between upgrades to avoid oscillation.
    if (next < gpu.pressure) this.cooldown = 18
    gpu.pressure = next
    this.good = 0
    this.warm = 760
    return true
  }
}
