import { combatReport } from '../../src/client/combat-report.js'
import { readFileSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import { join } from 'node:path'
import { Matrix4 } from 'three'
import { driveKeys, keyName } from '../../src/client/bindings.js'
import { paletteFor, type Frame, type Pilot, type GameEvent } from '../../src/shared/types.js'
import { home } from './platform.js'
import type { Surface, GraphicsInfo } from './gpu.js'
import type { PaintRequest } from './painter.js'
import type { Room } from './network.js'
import type { Scene } from './scene.js'
import type { Controls } from './controls.js'
import type { Profile } from './preferences.js'
import { ConsolePort } from './console.js'

let version = 0
export class Hud {
  readonly console: ConsolePort
  private painter: Worker
  private matrix = new Matrix4()
  private next = 0
  private overlay?: Surface
  private spare?: Uint8Array
  private pending?: Promise<void>
  private done?: () => void
  private failure?: Error
  serial = 0
  lastKnockout = ''
  getNotice(now: number) {
    if (now >= this.expiry) return
    return { text: this.notice, color: '#ffe599', time: this.expiry - now, id: this.serial }
  }
  private notice = ''
  private expiry = 0

  constructor(
    readonly room: Room,
    readonly scene: Scene,
    readonly controls: Controls,
    profile: Profile,
    info: GraphicsInfo,
    practice: string,
  ) {
    this.console = new ConsolePort(room, scene, profile, info)
    this.console.practice = practice
    this.console.change = () => this.invalidate()
    const source = readFileSync(join(home, 'hud.cjs'), 'utf8')
    this.painter = new Worker(source, { eval: true, workerData: room.arena })
    this.painter.on('error', (e) => {
      this.failure = e
      this.done?.()
    })
    this.painter.on('exit', (code) => {
      if (code && this.pending) {
        this.failure ??= Error('HUD worker stopped')
        this.done?.()
      }
    })
    this.painter.on('message', () => this.done?.())
    this.log(room.arena.map.name + '    /    Room ' + room.hello.code + '    /    Vulkan', '#a1ffdd')
    const b = scene.prefs.bindings
    this.log(
      driveKeys(b) +
        '   Drive      ' +
        keyName(b, 'fire') +
        '   Fire      ' +
        keyName(b, 'use') +
        '   Use      ' +
        keyName(b, 'identify') +
        '   Identify      Esc   Menu',
      '#ffe59e',
    )
  }
  log(text: string, color = '#f9fbf0') {
    this.console.log(text, color)
  }
  invalidate() {
    this.next = 0
  }
  note(text: string) {
    this.notice = text
    this.serial++
    this.expiry = performance.now() + 1750
    this.invalidate()
  }
  event(e: GameEvent, f: Frame, me: Pilot) {
    const mine = e.who === me.id,
      other = f.pilots.find((p) => p.id === e.other),
      actor = f.pilots.find((p) => p.id === e.who)
    const catalog = this.room.arena.catalog
    const color = paletteFor(catalog, e.team ?? me.team).hud
    if (mine && e.kind === 'grab') {
      const flag = catalog.flags[e.info ?? '']
      if (flag) this.log(flag.code + '   ' + flag.name + '   ·   ' + flag.description, '#f9fbf0')
    }
    if (mine && e.kind === 'spawn') this.lastKnockout = ''
    if (mine && e.kind === 'door' && e.info === 'blocked') this.note('Portal blocked')
    if (mine && (e.kind === 'identify' || (e.kind === 'hit' && me.hp > 0))) {
      const text = combatReport(e, this.room.arena, other)
      this.log(text, e.kind === 'hit' ? '#ffca8b' : '#e4f5ee')
      this.note(text)
    }
    if (mine && e.kind === 'blast') {
      this.console.nemesis = e.other ?? ''
      this.lastKnockout = combatReport(e, this.room.arena, other)
      this.log(this.lastKnockout, '#ffca8b')
    } else if (e.kind === 'blast' && actor && other) {
      this.log(
        actor === other ? actor.name + ' caught a ricochet' : other.name + ' defeated ' + actor.name,
        color,
      )
      if (other.id === me.id && !mine) this.note('Defeated ' + actor.name)
    }
    if (e.kind === 'score' && actor) this.log(actor.name + ' scored', color)
    if (e.kind === 'join' || e.kind === 'leave')
      this.log((actor?.name ?? e.info ?? 'Pilot') + (e.kind === 'join' ? ' joined' : ' left'), color)
  }

  // The painter never writes to the current front buffer. Only wait for
  // the first frame, resizes and explicit screenshots. Skip stale HUD work
  // if a slower host is still drawing the last update.
  async draw(
    now: number,
    frame: Frame,
    viewer: Pilot,
    width: number,
    height: number,
    capture = false,
  ): Promise<Surface> {
    if (this.failure) throw this.failure
    const force = capture || !this.overlay || this.overlay.width !== width || this.overlay.height !== height
    if (!force && (now < this.next || this.pending)) return this.overlay!
    if (this.pending) await this.pending
    if (this.failure) throw this.failure
    this.next = now + 1000 / 90
    const { console: s, scene } = this,
      { field } = scene
    const size = width * height * 4
    const pixels = this.spare?.length === size ? this.spare : new Uint8Array(new SharedArrayBuffer(size))
    const prefs = s.commands.forcedRadar ? { ...scene.prefs, showRadar: true } : scene.prefs
    const request: PaintRequest = {
      now,
      width,
      height,
      pixels,
      prefs,
      frame,
      viewer,
      watch: s.watching,
      rules: s.arena.rules,
      gravity: s.arena.map.gravity,
      matrix: this.matrix
        .multiplyMatrices(field.camera.projectionMatrix, field.camera.matrixWorldInverse)
        .toArray(),
      camera: field.camera.position.toArray(),
      aspect: field.camera.aspect,
      fov: field.camera.getEffectiveFOV(),
      beams: field.fx.beams.segments,
      pointer: this.controls.pointer,
    }
    const task = (this.pending = new Promise<void>((resolve) => {
      this.done = () => {
        this.spare = this.overlay?.pixels as Uint8Array | undefined
        this.overlay = { pixels, width, height, serial: ++version }
        this.pending = this.done = undefined
        resolve()
      }
    }))
    this.painter.postMessage(request)
    if (force) await task
    if (this.failure) throw this.failure
    return this.overlay!
  }
  async dispose() {
    this.controls.reset()
    this.pending = this.done = undefined
    await this.painter.terminate()
  }
}
