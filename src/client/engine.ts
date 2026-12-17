import { preparePlume } from './render/gpu/plume.js'
import * as THREE from 'three'
import type { Catalog } from '../shared/content.js'
import type { Prefs } from './profile.js'
import { Garage } from './render/garage.js'
import { device, FrameBudget, refreshDevice, renderPlan, type Adapter } from './render/gpu/profile.js'
import { resetSurfaces } from './render/gpu/surfaces.js'
import { FrameRate, FramePacer } from './frame-rate.js'
import { Sound } from './sound.js'

export interface ActiveView {
  draw: (renderer: THREE.WebGLRenderer, t: number, dt: number, drawScene: boolean) => void
  resize: (w: number, h: number) => void
  context: (lost: boolean) => void
  dispose: () => void
}

export class Engine {
  readonly renderer: THREE.WebGLRenderer
  readonly garage: Garage
  readonly sound = new Sound()
  readonly counter = new FrameRate()
  readonly pacing = new FramePacer()
  private budget = new FrameBudget()
  private lost = false
  staticMenu = false
  private backgroundDrawn = false
  private last = 0
  private phase = 0
  private fence: WebGLSync | null = null
  readonly gpu: Adapter
  active?: ActiveView
  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly catalog: Catalog,
    public prefs: Prefs,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      // Resolve geometry in our own targets. Multisampling the final
      // fullscreen triangle again can present an empty frame on capture.
      antialias: false,
      powerPreference: 'high-performance',
    })
    this.gpu = device(this.renderer)
    const status = document.createElement('div')
    status.className = 'graphics-lost'
    status.setAttribute('role', 'status')
    status.textContent = 'Restoring graphics…'
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault()
      this.lost = true
      this.counter.reset()
      this.pacing.reset(true)
      this.fence = null
      resetSurfaces()
      this.garage.invalidate()
      this.active?.context(true)
      this.sound.silence()
      document.body.append(status)
    })
    // The first restored frame re-renders the sky convolution, surface maps
    // and sun atlas. Disposals must happen earlier, while the context is lost.
    canvas.addEventListener('webglcontextrestored', () => {
      refreshDevice(this.renderer)
      this.budget.reset()
      this.active?.context(false)
      this.resize()
      this.lost = false
      status.remove()
    })
    // A dialog can open before the panorama or material images finish
    // decoding. Refresh the retained view once their loading batch completes.
    THREE.DefaultLoadingManager.onLoad = () => {
      this.backgroundDrawn = false
    }
    this.garage = new Garage(catalog)
    this.apply(prefs)
    canvas.addEventListener('pointerdown', (e) => {
      if (this.active) return
      canvas.setPointerCapture(e.pointerId)
      this.garage.pointer('start', e.clientX)
    })
    canvas.addEventListener('pointermove', (e) => {
      if (!this.active) this.garage.pointer('move', e.clientX)
    })
    canvas.addEventListener('lostpointercapture', () => this.garage.pointer('end', 0))
    // A browser can suspend output more than once, including after a tab
    // switch or a change of audio device. Resume inside the activating event.
    const resume = () => this.sound.unlock()
    for (const event of ['pointerdown', 'keydown', 'touchend', 'click'])
      document.addEventListener(event, resume, { capture: true, passive: true })
    document.addEventListener('visibilitychange', () => {
      this.counter.reset()
      this.pacing.reset(true)
      if (document.hidden) this.sound.silence()
      else {
        this.backgroundDrawn = false
        this.sound.resume()
      }
    })
    window.addEventListener('resize', () => this.resize())
    this.renderer.setAnimationLoop((now) => this.render(now))
  }
  apply(prefs: Prefs) {
    const prev = this.prefs
    const change = prev.quality !== prefs.quality || !this.last
    if (prev.pacing !== prefs.pacing || prev.frameCap !== prefs.frameCap || change) this.pacing.reset()
    this.prefs = prefs
    // Retain a static menu's scene across slider, binding and audio edits.
    if (!this.last || prev.reduced !== prefs.reduced || prev.antialias !== prefs.antialias) {
      document.body.classList.toggle('reduce-motion', prefs.reduced)
      this.backgroundDrawn = false
    }
    if (!this.last || prev.muted !== prefs.muted || prev.volume !== prefs.volume) this.sound.apply(prefs)
    if (
      !this.last ||
      prev.model !== prefs.model ||
      prev.team !== prefs.team ||
      prev.previewFlag !== prefs.previewFlag
    ) {
      this.garage.select(prefs.model, prefs.team, prefs.previewFlag)
      this.backgroundDrawn = false
    }
    if ((!this.last || !prev.raymarchedFire) && prefs.raymarchedFire) void preparePlume()
    if (change) {
      this.gpu.pressure = 0
      this.budget.reset()
      this.resize()
    }
  }
  resize() {
    this.backgroundDrawn = false
    const { quality } = this.prefs
    const { low: fast, scale } = renderPlan(this.gpu, this.prefs)
    const w = Math.max(1, innerWidth),
      h = Math.max(1, innerHeight)
    const maxPixels =
      fast && this.gpu.software
        ? this.active
          ? 253000
          : 515000
        : fast
          ? this.active
            ? 620000
            : 1280000
          : quality === 'ultra'
            ? 6000000
            : quality === 'high'
              ? 3650000
              : this.gpu.discrete && quality !== 'medium'
                ? 2750000
                : 1630000
    const ratio =
      (this.active ? scale : 1) *
      Math.min(
        this.gpu.maxTexture / Math.max(w, h),
        Math.sqrt(maxPixels / (w * h)),
        fast ? 1 : Math.max(devicePixelRatio, quality === 'ultra' ? 1.42 : quality === 'high' ? 1.15 : 1),
      )
    this.renderer.shadowMap.enabled = !fast
    this.renderer.setPixelRatio(ratio)
    this.renderer.setSize(w, h, false)
    this.garage.resize(w, h)
    this.active?.resize(w, h)
  }
  switch(view?: ActiveView) {
    this.active?.dispose()
    this.budget.reset()
    this.counter.reset()
    this.pacing.reset()
    if (!view) this.gpu.pressure = 0
    if (view) this.garage.releaseFrame()
    this.active = view
    if (this.lost) view?.context(true)
    this.canvas.style.cursor = view ? 'crosshair' : ''
    this.resize()
    if (!view) this.sound.silence()
  }
  private render(now: number) {
    if (document.hidden || this.lost) return
    if (now <= this.last) return
    // Retain the WebGL background while scrolling or editing a menu.
    const still = !this.active && this.staticMenu
    if (still && this.backgroundDrawn) return
    if (!still) this.backgroundDrawn = false
    const cap = this.prefs.frameCap
    const menuRate = Math.min(cap || Infinity, this.gpu.software ? 17 : 48)
    const due = this.pacing.due(now, !!this.active, this.prefs.pacing, this.active ? cap : menuRate)
    const dt = Math.min(0.1, (now - this.last) * 0.001)
    if (!this.active && !due && !still) return
    if (this.active && this.budget.sample(now - this.last, this.gpu, this.prefs)) this.resize()
    this.last = now
    if (!due && this.active) {
      this.active.draw(this.renderer, now / 1000, dt, false)
      return
    }
    this.phase += dt * (this.prefs.reduced ? 0.18 : 1)
    // A software driver can announce another animation frame while earlier
    // work is still queued. Keep one draw in flight. Never wait synchronously
    // or skip gathering input while the previous image is being rasterized.
    const gl = this.gpu.software ? (this.renderer.getContext() as WebGL2RenderingContext) : null
    if (gl && this.fence) {
      if (gl.clientWaitSync(this.fence, 0, 0) === gl.TIMEOUT_EXPIRED) {
        this.active?.draw(this.renderer, now / 1000, dt, false)
        return
      }
      gl.deleteSync(this.fence)
      this.fence = null
    }
    if (this.active) this.active.draw(this.renderer, now / 1000, dt, true)
    else {
      this.garage.render(this.renderer, this.phase, dt, this.prefs.reduced, renderPlan(this.gpu, this.prefs))
      this.backgroundDrawn = still
    }
    this.counter.drawn(now)
    if (gl) {
      this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
      gl.flush()
    }
  }
}
