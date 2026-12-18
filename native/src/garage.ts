import * as T from 'three'
import { Garage } from '../../src/client/render/garage.js'
import { renderPlan } from '../../src/client/render/gpu/profile.js'
import type { Catalog } from '../../src/shared/content.js'
import type { Prefs } from '../../src/client/profile.js'
import { gpu, emptySurface } from './gpu.js'
import type { Surface } from './panel-surface.js'
import { Materials } from './materials.js'
import { Meshes } from './meshes.js'
import { assetsReady } from './platform.js'
import { nativeAdapter } from './scene.js'
import { frameFloats } from './rays.js'

export class Terrace {
  readonly place: Garage
  displayTank = ''
  private backdrop = new T.TextureLoader().load('/art/highlands.webp')
  private sky = 0
  private uniforms = new Float32Array(frameFloats)
  private matrix = new T.Matrix4()
  private meshes: Meshes
  private adapter = nativeAdapter(gpu.info())
  private t = 0
  private background?: ReturnType<Meshes['gather']>
  private identity = ''
  private revision = 0

  constructor(
    c: Catalog,
    private p: Prefs,
  ) {
    this.place = new Garage(c, true)
    this.meshes = new Meshes(new Materials(c.maps[c.defaults.map]))
    this.place.select(p.model, p.team, p.previewFlag, renderPlan(this.adapter, p).low)
    this.backdrop.colorSpace = T.SRGBColorSpace
  }
  async ready() {
    await assetsReady()
    this.sky = this.meshes.materials.texture(this.backdrop)
  }
  private compose(width: number, height: number, dt: number, focus: boolean) {
    const { place, p, uniforms: w, matrix: m } = this
    const { camera, mainLight: light, scene } = place
    const plan = renderPlan(this.adapter, p)
    place.select(this.displayTank || p.model, p.team, p.previewFlag, plan.low)
    place.setFocus(focus, width, height)
    place.resize(width, height)
    place.advance((this.t += dt), dt, p.reduced)
    light.shadow.updateMatrices(light)
    const sun = light.shadow.camera
    m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).toArray(w, 0)
    m.invert().toArray(w, 16)
    m.identity().toArray(w, 32)
    m.multiplyMatrices(sun.projectionMatrix, sun.matrixWorldInverse).toArray(w, 48)
    w.copyWithin(64, 48, 64)
    camera.matrixWorld.toArray(w, 80)
    camera.projectionMatrixInverse.toArray(w, 96)
    camera.position.toArray(w, 112)
    w[115] = this.t
    light.position.clone().normalize().toArray(w, 116)
    w[119] = light.intensity
    light.color.toArray(w, 120)
    const mist = scene.fog as T.Fog
    mist.color.toArray(w, 124)
    w[127] = mist.far
    mist.color.toArray(w, 128)
    w[131] = mist.near
    w.set([0, 1, width, height], 136)
    for (const light of place.hoverLights) {
      if (light.intensity <= 0) continue
      const start = 256 + 8 * w[136]++
      light.position.toArray(w, start)
      w[start + 3] = light.distance
      light.color.toArray(w, start + 4)
      w[start + 7] = light.intensity
    }
    w.set([1, 1, 1], 156)
    w.set([camera.near, camera.far], 164)
    gpu.multisample(!!(plan.samples || plan.colorSamples))
    w[142] = Number(plan.fxaa)
    w[174] = Number(plan.low)
    w[172] = 1
    w[173] = width / height / (this.backdrop.image.width / this.backdrop.image.height)
    return this.meshes.gather(scene, camera)
  }
  draw(
    width: number,
    height: number,
    dt: number,
    focus: boolean,
    menu: Surface,
    capture = false,
    still = false,
  ) {
    const { p } = this
    const key = [
      width,
      height,
      focus,
      this.displayTank || p.model,
      p.team,
      p.previewFlag,
      p.quality,
      p.antialias,
      p.reduced,
    ].join('/')
    // Retain the packet too. After a resize or swapchain replacement
    // the renderer can rebuild the backdrop without stale scene handles.
    if (!still || this.identity !== key || !this.background) {
      this.identity = key
      this.background = this.compose(width, height, dt, focus)
      this.revision = (this.revision + 1) >>> 0 || 1
    }
    const batch = this.background
    return gpu.render(
      this.uniforms,
      batch.draws,
      batch.instances,
      batch.dynamic,
      emptySurface.pixels,
      1,
      1,
      emptySurface.serial,
      this.sky,
      capture,
      menu.pixels,
      menu.width,
      menu.height,
      menu.serial,
      this.revision,
    )
  }
  dispose() {
    this.place.dispose()
    this.backdrop.dispose()
    gpu.unload()
  }
}
