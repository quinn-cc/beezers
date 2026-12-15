import { Instruments, type InstrumentView } from '../../src/client/render/instruments.js'
import { type Frame, type Pilot, type Arena } from '../../src/shared/types.js'
import { canvas } from './platform.js'
import type { Prefs } from '../../src/client/profile.js'
import { workerData, parentPort } from 'node:worker_threads'
import { Matrix4, Vector3 } from 'three'

export type PaintRequest = {
  frame: Frame
  viewer: Pilot
  width: number
  height: number
  prefs: Prefs
  now: number
  watch: boolean
  matrix: number[]
  camera: number[]
  aspect: number
  fov: number
  beams: InstrumentView['fx']['beams']['segments']
  pointer: { x: number; y: number; active: boolean }
  pixels: Uint8Array
  rules: Arena['rules']
  gravity: number
}
class Painter {
  readonly screen = canvas.createCanvas(16, 16)
  private field: InstrumentView
  private instruments: Instruments
  private clip = new Matrix4()
  private fov = 63
  private point = new Vector3()
  constructor(private arena: Arena) {
    this.field = {
      arena,
      camera: { position: new Vector3(), aspect: 1, getEffectiveFOV: () => this.fov },
      fx: { beams: { segments: [] } },
      project: (p, h = 0) => {
        const v = this.point.set(p.x, p.y + h, p.z).applyMatrix4(this.clip)
        return { x: 0.5 + v.x * 0.5, y: 0.5 - v.y * 0.5, front: v.z < 1 && v.z > 0 }
      },
    }
    this.instruments = new Instruments(this.field, this.screen as unknown as HTMLCanvasElement)
  }
  draw(request: PaintRequest) {
    const { frame: f, viewer: p, prefs, now, width: w, height: h, watch, rules } = request
    this.clip.fromArray(request.matrix)
    this.field.camera.position.fromArray(request.camera)
    this.field.fx.beams = { segments: request.beams }
    this.field.camera.aspect = request.aspect
    this.fov = request.fov
    this.arena.rules = rules
    this.arena.map.gravity = request.gravity
    this.instruments.resize(w, h)
    this.instruments.draw(p, f, prefs, now * 0.001, request.pointer, watch)
    request.pixels.set(this.screen.data())
  }
}

if (parentPort) {
  const painter = new Painter(workerData as Arena)
  parentPort.on('message', (request: PaintRequest) => {
    painter.draw(request)
    parentPort!.postMessage('ready')
  })
}
