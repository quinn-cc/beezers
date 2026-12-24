import * as T from 'three'
import { gateSlots } from '../../src/client/render/gateways.js'
import { turfTint } from '../../src/client/render/ground.js'
import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { PlumeFrame } from '../../src/client/render/gpu/fire.js'
import { combustion } from '../../src/client/render/gpu/soot.js'
import { Field } from '../../src/client/render/arena.js'
import { renderPlan, type Adapter } from '../../src/client/render/gpu/profile.js'
import { hudEdges, panelLayout } from '../../src/client/render/instruments.js'
import { WaveOptics } from '../../src/client/render/gpu/waves.js'
import { sunVector } from '../../src/client/render/gpu/environment.js'
import type { Frame, Arena, Pilot } from '../../src/shared/types.js'
import type { Prefs } from '../../src/client/profile.js'
import { gpu, emptySurface, type GraphicsInfo } from './gpu.js'
import type { InstrumentFrame } from './instrument-stream.js'
import type { Surface } from './panel-surface.js'
import { Materials } from './materials.js'
import { maxBursts } from '../../src/client/render/gpu/lamps.js'
import { frameFloats, gasOffset, tubeOffset, wakeOffset, lightOffset, gateOffset, RayScene } from './rays.js'
import { Meshes } from './meshes.js'
import { assetsReady, assets, canvas } from './platform.js'

let plumeReady: Promise<void> | undefined
let plumeLoaded = false
function loadPlume() {
  return (plumeReady ??= readFile(join(assets, 'art/plume.bin'))
    .then((data) => promisify(gunzip)(data))
    .then((field) => {
      gpu.plume(field, combustion().image.data as Uint8Array)
      plumeLoaded = true
    })
    .catch((error) => console.warn('Using sprite explosions because the fire atlas could not load.', error)))
}

export function nativeAdapter(info: GraphicsInfo): Adapter {
  const samples = info.maxSamples > 1 ? info.maxSamples : 0
  const software = /llvmpipe|lavapipe|software/i.test(info.device)
  const discrete = !software && /nvidia|amd|radeon|arc/i.test(info.device)
  return {
    name: info.device,
    software,
    discrete,
    hdr: true,
    tracing: info.rayQuery,
    samples,
    colorSamples: samples,
    pressure: 0,
    maxTexture: 8192,
  }
}
const noInstruments = new Float32Array(0)
export class Scene {
  readonly field: Field
  readonly adapter: Adapter
  private msaa?: boolean
  private meshes: Meshes
  private rays = new RayScene()
  private u = new Float32Array(frameFloats)
  private plumes: PlumeFrame
  volumeCount = 0
  marchSteps = 0
  get queryCapable() {
    return this.adapter.tracing
  }
  get plan() {
    return renderPlan(this.adapter, this.prefs)
  }
  get volumetric() {
    return this.plan.volumes
  }
  private optics = new WaveOptics()
  private pv = new T.Matrix4()
  private sky = 0
  private lamps: number = 0
  constructor(
    arena: Arena,
    info: GraphicsInfo,
    readonly prefs: Prefs,
    readonly shadows: number,
  ) {
    this.adapter = nativeAdapter(info)
    this.field = new Field(
      arena,
      this.adapter,
      prefs,
      async (image) => (await canvas.loadImage(Buffer.from(image, 'base64'))) as unknown as HTMLImageElement,
    )
    this.field.resize(info.width, info.height)
    this.meshes = new Meshes(new Materials(arena.map))
    const { map } = arena,
      { style } = map
    const w = this.u
    // HUD edge color and alpha stops are constant for the scene. The garage
    // leaves these uniforms at zero, and headless frames have no text panel.
    w.set(
      hudEdges.color.map((value) => value / 255),
      1028,
    )
    w.set([hudEdges.top, hudEdges.bottom, hudEdges.topEnd, hudEdges.bottomStart], 1032)
    this.plumes = new PlumeFrame(sunVector(map))
    sunVector(map).toArray(w, 29 * 4)
    w[29 * 4 + 3] = style.sunIntensity
    new T.Color(style.sun).toArray(w, 30 * 4)
    new T.Color(style.sky).toArray(w, 31 * 4)
    new T.Color(style.mist).toArray(w, 32 * 4)
    this.field.lighting.sky.material.uniforms.skyPlacement.value.toArray(w, 33 * 4)
    w[135] = style.night ? 1 : style.dusk ? (map.surface === 'apocalypse' ? -2 : -1) : 0
    w.set(map.size, 38 * 4)
    w[38 * 4 + 2] = style.wetness ?? { coast: 0.21, blossom: 0.75, alpine: 0.61, mesa: 0 }[style.biome]
    turfTint(style).toArray(w, 39 * 4)
    new T.Color(style.lane).lerp(new T.Color('#fffae8'), 0.55).toArray(w, 40 * 4)
  }
  private async prepareFire() {
    this.adapter.volumeReady = false
    await loadPlume()
    this.adapter.volumeReady = plumeLoaded
  }
  async ready() {
    await Promise.all([assetsReady(), this.plan.volumes && this.prepareFire(), this.field.flagPrints.ready])
    this.sky = this.meshes.materials.texture(this.field.lighting.sky.material.uniforms.sky.value)
  }
  private light(at: T.Vector3, range: number, r: number, g: number, b: number, energy: number) {
    if (this.lamps >= 96 || energy < 0.0001) return
    const idx = 256 + 8 * this.lamps++
    at.toArray(this.u, idx)
    this.u[idx + 3] = range
    this.u[idx + 4] = r
    this.u[idx + 5] = g
    this.u[idx + 6] = b
    this.u[idx + 7] = energy
  }
  advance(frame: Frame, viewer: Pilot, dt: number, height: number) {
    const { prefs, field, u: w, pv } = this
    const { scene, camera } = field,
      plan = this.plan
    // Switching presets during play must not block a frame on disk I/O.
    if (plan.volumes && !plumeLoaded) {
      void this.prepareFire()
      plan.volumes = plan.prelight = false
    }
    const multi = !!(plan.samples || plan.colorSamples)
    if (multi !== this.msaa) {
      gpu.multisample(multi)
      this.msaa = multi
    }
    plan.shadowSize = this.shadows
    field.advance(frame, viewer, prefs, dt, plan, height)
    scene.updateMatrixWorld()
    const { sky, waves, shutter, fixtures, wind, visor, lamps, tide } = field.lighting
    field.headlights.write(w, lightOffset)
    if (tide) {
      const { uWakeCount, uWakeMotion, uWakeShape } = tide.uniforms
      w[155] = 1 + uWakeCount.value
      for (let i = 0; i < uWakeCount.value; i++) {
        uWakeShape.value[i].toArray(w, wakeOffset + 4 * i)
        uWakeMotion.value[i].toArray(w, wakeOffset + 4 * (i + uWakeShape.value.length))
      }
    }
    this.marchSteps = this.volumeCount = w[1056] = 0
    if (plan.volumes && lamps.bursts.length) {
      const screen = { height, width: Math.round(height * camera.aspect) }
      const {
        used,
        lit,
        steps,
        width,
        height: h,
      } = this.plumes.layout(camera, lamps.bursts, plan.ultra, screen, plan.sparseParticles, plan.prelight)
      w.set([lit, Number(prefs.reduced)], 1024)
      for (let i = 0; i < lit; i++) this.plumes.litPhases[i].toArray(w, 1040 + 4 * i)
      for (let i = 0; i < used; i++) {
        this.plumes.events[i].toArray(w, gasOffset + 4 * i)
        this.plumes.phases[i].toArray(w, gasOffset + 4 * maxBursts + 4 * i)
      }
      this.volumeCount = used
      this.marchSteps = used ? steps : 0
      w.set([used, steps, width, h], 1056)
    }
    pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).toArray(w, 0)
    pv.invert().toArray(w, 16)
    shutter.uniforms.previousClip.value.toArray(w, 32)
    this.lamps = 0
    let count = 0
    for (const o of scene.children) {
      if (!plan.low && o instanceof T.DirectionalLight && count < 2) {
        o.shadow.updateMatrices(o)
        const cam = o.shadow.camera
        pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).toArray(w, 48 + count++ * 16)
      } else if (o instanceof T.PointLight && o.visible && plan.lights) {
        this.light(o.position, o.distance, o.color.r, o.color.g, o.color.b, o.intensity)
      }
    }
    if (count === 1) w.copyWithin(64, 48, 64)
    if (plan.lights)
      for (const item of fixtures.sources) {
        if (field.arena.map.surface === 'apocalypse') {
          // The native fragment loop visits every submitted emitter. Only
          // submit nearby wall lights and fade them before culling.
          const amount =
            1 - T.MathUtils.smoothstep(item.center.distanceToSquared(camera.position), 28 * 28, 46 * 46)
          if (amount <= 0) continue
          const single = item.bulbs[0].distanceToSquared(item.bulbs[1]) < 1
          if (single) this.light(item.center, 8, 1, 0.43, 0.13, 6.25 * item.power * amount)
          else for (const p of item.bulbs) this.light(p, 9, 1, 0.43, 0.13, 4.1 * item.power * amount)
        } else this.light(item.center, 6, 1, 0.465, 0.14, 6.25 * item.power)
      }
    camera.matrixWorld.toArray(w, 80)
    camera.projectionMatrixInverse.toArray(w, 96)
    camera.position.toArray(w, 112)
    w[115] = wind
    const fog = scene.fog as T.Fog
    w[127] = fog.far
    w[131] = fog.near
    w[138] = height * camera.aspect
    w[139] = height
    w[136] = this.lamps
    w[137] = prefs.exposure
    w[140] = shutter.uniforms.shutter.value
    w[141] = prefs.clarity
    w[142] = Number(plan.fxaa)
    w[143] = plan.bloom ? (prefs.reduced ? 0.063 : 0.145) : 0
    field.phase.lens.toArray(w, 144)
    visor.state.toArray(w, 148)
    w[164] = camera.near
    w[165] = camera.far
    w[166] = plan.shafts && !field.arena.map.style.night ? (plan.ultra ? 24 : plan.high ? 16 : 10) : 0
    w[167] = plan.ambient && !plan.tracing ? 1 : 0
    w[174] = Number(plan.low)
    this.optics.bind(waves, camera, prefs.reduced, field.fx.beams, field.fx.bolts)
    const optics = this.optics.uniforms
    w[168] = optics.frontCount.value
    w[169] = optics.ripples.value
    w[170] = optics.waveMotion.value
    w[171] = optics.tubeCount.value
    for (let i = 0; i < w[171]; i++) {
      optics.tubeStart.value[i].toArray(w, tubeOffset + 4 * i)
      optics.tubeAxis.value[i].toArray(w, tubeOffset + 4 * (optics.tubeStart.value.length + i))
    }
    for (let i = 0; i < w[168]; i++) {
      optics.fronts.value[i].toArray(w, 176 + 4 * i)
      optics.tints.value[i].toArray(w, 200 + 4 * i)
      w[224 + 4 * i] = optics.widths.value[i]
    }
    this.rays.update(field, w, plan)
    const portals = field.gateways.active
    const reflection =
      portals.length < gateSlots
        ? field.traceWorld.openings.views.atlasView(camera, field.arena.map, plan)
        : undefined
    const views = reflection ? [...portals, reflection] : portals
    w[gateOffset + 2] = reflection ? views.length : 0
    w[gateOffset + 3] = reflection?.fade ?? 0
    w[gateOffset] = views.length
    w[gateOffset + 1] = Number(views.length === 1 && views[0].pixels > 512 && plan.high)
    for (let i = 0; i < views.length; i++) {
      const slot = gateOffset + 4 + 16 * i
      views[i].clip.toArray(w, slot)
      views[i].invClip.toArray(w, slot + 64)
      views[i].eye.matrixWorld.toArray(w, slot + 128)
    }
    return this.meshes.gather(scene, camera, sky, views, field.reflectionOnly?.root)
  }
  draw(
    batch: ReturnType<Scene['advance']>,
    overlay: Surface | InstrumentFrame,
    capture = false,
    menu = emptySurface,
    foldConsole = false,
  ) {
    const { width, height } = overlay
    const atlas = 'atlas' in overlay ? overlay.atlas : overlay
    const commands = 'commands' in overlay ? overlay.commands : noInstruments
    // The text layer keeps its console ready. Mask it in this very frame
    // without waiting for a layout, paint and another trip through WebKit.
    const u = this.u
    u[252] = 'atlas' in overlay ? 1 / width : 0
    u[253] = 'atlas' in overlay ? 1 / height : 0
    u[248] = u[249] = u[250] = u[251] = 0
    if (foldConsole) {
      const layout = panelLayout(width, height, this.prefs, false)
      if (!layout.compact) {
        u[248] = (layout.x - 1) / width
        u[249] = (height - layout.gap - layout.height - 1) / height
        u[250] = (width - layout.gap + 1) / width
        u[251] = (height - layout.gap + 1) / height
      }
    }
    const stats = gpu.render(
      this.u,
      batch.draws,
      batch.instances,
      batch.dynamic,
      atlas.pixels,
      atlas.width,
      atlas.height,
      atlas.serial,
      this.sky,
      capture,
      menu.pixels,
      menu.width,
      menu.height,
      menu.serial,
      0,
      commands,
    )
    if (stats.drawn) this.field.resize(stats.width, stats.height)
    return stats
  }
  dispose() {
    this.field.dispose()
    gpu.unload()
  }
}
export async function saveScreen(filename: string, width: number, height: number) {
  const pixels = gpu.capture()
  const output = canvas.createCanvas(width, height)
  const decoded = new canvas.ImageData(
    new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength),
    width,
    height,
  )
  output.getContext('2d').putImageData(decoded, 0, 0)
  await writeFile(filename, await output.encode('png'))
  return pixels
}
