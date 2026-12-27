import { home, loadLocal } from './platform.js'
import { desktopStage } from './failure.js'
import { cursorNames, pointerImage } from '../../src/client/pointers.js'
import { gameTitle } from '../../src/shared/version.mjs'
import { join } from 'node:path'
import type { Surface } from './panel-surface.js'
import type { SubmissionTimes } from './cadence.js'
import type { InputEvent } from './controls.js'
import type { PointerIcon } from './ipc.js'

export interface GraphicsOptions {
  width: number
  height: number
  shadow: number
  samples: number
  validate: boolean
  vsync: boolean
  offscreen: boolean
  hidden: boolean
  gpu?: string
  fitWindow?: boolean
  disableQueries?: boolean
  fullscreen: boolean
}
export interface GraphicsInfo {
  device: string
  diagnostics: string
  displayScale: number
  width: number
  height: number
  present: string
  samples: number
  maxSamples: number
  errors: number
  warnings: number
  timings: boolean
  rayQuery: boolean
  rayTriangles: number
  rayInstances: number
  driver?: string
  hz?: number
}
export interface Stats extends SubmissionTimes {
  drawn: boolean
  displayScale: number
  width: number
  height: number
  calls: number
  overlayUpload: number
  overlaySource: number
  scene: number
  shadow: number
  post: number
  submit: number
}
interface Graphics {
  open(o: GraphicsOptions & { shaders: string; title: string }, ...pointers: Uint8Array[]): GraphicsInfo
  openGarage(url: string): boolean
  openHosting(guide: boolean): boolean
  openCreator(): boolean
  preferredLocales(): string[]
  info(): GraphicsInfo
  geometry(points: Float32Array, indices: Uint32Array, temporary?: boolean): number
  rayMesh(positions: Float32Array): number
  retire(id: number): void
  plume(flow: Uint8Array, vapor: Uint8Array): void
  texture(pixels: Uint8Array | Uint8ClampedArray, width: number, height: number, flags: number): number
  material(images: Uint32Array): number
  render(
    globals: Float32Array,
    batches: Float32Array,
    instances: Float32Array,
    stream: Float32Array,
    pixels: Surface['pixels'],
    w: number,
    h: number,
    version: number,
    sky: number,
    capture: boolean,
    menu: Surface['pixels'],
    mw: number,
    mh: number,
    revision: number,
    backdrop?: number,
    instruments?: Float32Array,
  ): Stats
  capture(): Buffer
  unload(): void
  poll(): InputEvent[]
  fullscreen(): boolean
  relative(enable: boolean): boolean
  cursor(icon: PointerIcon): void
  cursorDirty(): boolean
  multisample(enable: boolean): void
  waitRemaining(ms: number): void
  input(enabled: boolean): void
  audioOpen(cutoff: number, mix: number): string
  audioLoad(id: number, encoded: Uint8Array): void
  audioListen(volume: number, space: number, clear: boolean, zoned?: boolean): void
  audioPlay(
    id: number,
    volume: number,
    pan: number,
    space: number,
    rate: number,
    delay?: number,
    cutoff?: number,
    lag?: number,
    order?: number,
    priority?: number,
  ): boolean
  audioLayer(
    slot: number,
    ...parameters:
      | []
      | [
          index: number,
          gain: number,
          rate: number,
          finish: number,
          seconds: number,
          cutoff: number,
          start: number,
          end: number,
          fade: number,
        ]
  ): boolean
  audioInfo(): {
    layers: number
    loopFrames: number
    driver: string
    loaded: number
    peak: number
    meter: number
    filtered: number
    played: number
    returns: number
  }
  close(): void
}
export const emptySurface: Surface = { pixels: new Uint8Array(4), width: 1, height: 1, serial: 0xffffffff }
if (process.env.BEEZERS_TRACE_STARTUP === '1') console.log('Loading SDL and the Vulkan loader')
desktopStage('module')
export const gpu = loadLocal(join(home, 'beezers.node')) as Graphics
desktopStage('launch')
if (process.env.BEEZERS_TRACE_STARTUP === '1') console.log('Loaded renderer')
export function open(o: GraphicsOptions) {
  return gpu.open(
    { ...o, shaders: join(home, 'shaders'), title: gameTitle },
    ...cursorNames.map(pointerImage),
  )
}
