import { activeCatalog } from '../shared/world.js'
import type { Catalog } from '../shared/content.js'
import {
  neutral,
  type Arena,
  type Commands,
  type ControlPacket,
  type Frame,
  type GameEvent,
  type Observer,
  type ServerPacket,
  type WaitingRoom,
} from '../shared/types.js'
import { ObserverCamera } from './observer.js'
import { Prediction, trimEvents } from './prediction.js'

export type Welcome = Extract<ServerPacket, { op: 'welcome' }> & { entry?: WaitingRoom['state'] }
export type Review = Extract<ServerPacket, { op: 'review' }>

// Interactive clients can build the arena on the first roster. Headless
// clients and hosts without previews retain the original join handshake.
export function opening(packet: ServerPacket, interactive: boolean): Welcome | undefined {
  if (packet.op === 'welcome') return packet
  if (interactive && packet.op === 'teams' && packet.preview)
    return {
      ...packet.preview,
      op: 'welcome',
      rules: packet.state.rules,
      watch: false,
      entry: packet.state,
    }
}

// Recorded snapshots replace live traffic on the same connection. Both
// clients keep the driver's input sequence separate from the tape clock.
export class MatchStream {
  readonly arena: Arena
  readonly live: Prediction
  readonly observer = new ObserverCamera()
  readonly events: GameEvent[] = []
  observers: Observer[]
  ping = 0
  review?: Review
  private playback?: Prediction
  private resuming = false
  private lastFrame = performance.now()
  onReports?: (round: number, reports: Frame['reports']) => void
  onReviewReset?: () => void

  constructor(
    catalog: Catalog,
    readonly hello: Welcome,
    transmit: (input: ControlPacket) => void,
  ) {
    const { rules, settings, id, frame, paced, driverPoses } = hello
    const active = activeCatalog(catalog, rules, settings)
    this.arena = { map: active.maps[rules.map], rules: { ...rules }, catalog: active }
    this.observers = hello.observers ?? []
    this.live = new Prediction(this.arena, id, frame, transmit, paced, driverPoses)
    this.live.onPreview = (e) => this.events.push(e)
  }
  get prediction() {
    return this.playback ?? this.live
  }
  get watching() {
    return !!this.hello.entry || !!this.review || this.hello.watch
  }
  get selected() {
    if (this.hello.entry) return ''
    return this.watching ? (this.observer.target(this.prediction.latest.pilots)?.id ?? '') : this.hello.id
  }
  get viewer() {
    if (this.hello.entry) return this.observer.overview(this.arena)
    const id = this.selected
    const { driver, latest } = this.prediction
    if (driver && driver.id === id) return driver
    return latest.pilots.find((p) => p.id === id) ?? latest.pilots[0]
  }
  delayed(now: number) {
    return !this.hello.entry && !this.review && now - this.lastFrame > 1600
  }
  // The transport owns admission, disconnects, command replies and chat.
  accept(packet: ServerPacket, now: number) {
    switch (packet.op) {
      case 'teams':
      case 'lobby':
        if (!this.hello.entry) return false
        this.hello.entry = packet.state
        if (packet.op === 'teams' && packet.preview) this.live.receive(packet.preview.frame, now, true)
        break
      case 'welcome':
        if (!this.hello.entry || packet.id !== this.hello.id || packet.code !== this.hello.code) return false
        // Keep the same socket, field and assets. Start prediction at the
        // actual seat, never at an interpolated position from the preview.
        Object.assign(this.hello, packet)
        delete this.hello.entry
        if (packet.settings) this.accept({ op: 'settings', ...packet.settings }, now)
        this.observers = packet.observers ?? []
        this.lastFrame = now
        this.events.length = 0
        this.live.receive(packet.frame, now, true)
        break
      case 'frame':
        this.lastFrame = now
        this.receiveFrame(packet.frame, now)
        break
      case 'review':
        this.lastFrame = now
        this.review = packet.status === 'stop' ? undefined : packet
        if (packet.status === 'stop' || packet.status === 'load') {
          this.resuming = packet.status === 'stop'
          this.playback = undefined
          this.events.length = 0
          this.observer.select()
          this.onReviewReset?.()
        }
        break
      case 'settings':
        Object.assign(this.arena.catalog.physics, packet.physics)
        this.arena.map.gravity = packet.gravity
        Object.assign(this.arena.rules, packet.rules)
        break
      case 'observers':
        this.observers = packet.observers
        break
      case 'pong':
        this.ping = Math.round(now - packet.time)
        break
      default:
        return false
    }
    return true
  }
  private receiveFrame(frame: Frame, now: number) {
    if (this.review) {
      // Loading or pausing, then starting the player, can deliver the
      // same checkpoint twice. Play its sounds and reports only once.
      if (this.playback?.latest.tick === frame.tick) return
      if (!this.playback || frame.tick < this.playback.latest.tick) {
        this.playback = new Prediction(this.arena, '', frame, () => {})
        this.events.length = 0
        this.events.push(...frame.events)
      } else this.events.push(...this.playback.receive(frame, now))
    } else {
      this.events.push(...this.live.receive(frame, now, this.resuming))
      this.resuming = false
    }
    trimEvents(this.events, frame, this.selected)
    if (!this.hello.entry) this.onReports?.(frame.round, frame.reports)
  }
  sample(
    time: number,
    dt: number,
    read: (until: number, dead: boolean, grounded: boolean) => Commands,
    firePending = false,
    usePending = false,
  ) {
    let f: Frame
    if (this.hello.entry) {
      return { f: this.live.sample(time, dt, neutral), viewer: this.observer.overview(this.arena) }
    }
    if (this.review) {
      f =
        !this.playback || this.review.status === 'load' || this.review.status === 'pause'
          ? this.prediction.latest
          : this.playback.sample(time, dt, neutral)
    } else if (this.resuming) {
      // Do not send a stale local pose before the first live snapshot.
      f = this.live.latest
    } else {
      f = this.live.sample(
        time,
        dt,
        (until, grounded) => read(until, this.viewer?.hp === 0, grounded),
        firePending,
        usePending,
      )
    }
    const selected = this.selected
    const viewer =
      f.pilots.find((p) => p.id === selected) ??
      f.pilots[0] ??
      (this.watching ? this.observer.overview(this.arena) : undefined)
    return { f, viewer }
  }
}
