import { ObserverCamera } from './observer.js'
import { arenaSocket, phoneApp } from './transport.js'
import { activeCatalog } from '../shared/world.js'
import { preferredSide } from '../shared/teams.js'
import { listeningSpace } from './acoustics.js'
import { ClientCommands } from './commands.js'
import { keyName, driveKeys, type Action } from './bindings.js'
import type * as THREE from 'three'
import { executeShortcut } from './shortcuts.js'
import { dist } from '../shared/geometry.js'
import { identifyTarget } from '../shared/vision.js'
import {
  OFFLINE_VIEW_TIMEOUT_MS,
  type Arena,
  type ClientPacket,
  type Frame,
  type GameEvent,
  type JoinRequest,
  type Observer,
  type ServerPacket,
  type WaitingRoom,
} from '../shared/types.js'
import { MatchConsole, type Panel } from './match-console.js'
import { decode } from '../shared/wire.js'
import type { ActiveView, Engine } from './engine.js'
import { Controls, type Shortcut } from './input.js'
import { FrameHistory } from './frame-rate.js'
import { SceneTimer } from './render/gpu/timing.js'
import { Prediction } from './prediction.js'
import { wantsTouch, type Update } from './profile.js'
import { Field } from './render/arena.js'
import { Instruments } from './render/instruments.js'

type Welcome = Extract<ServerPacket, { op: 'welcome' }>
// Admission refusals are shown in the lobby and can be resolved there.
export class JoinDenied extends Error {}
export function connect(
  request: JoinRequest,
  signal: AbortSignal,
  waiting?: (room: WaitingRoom) => void,
): Promise<[WebSocket, Welcome]> {
  return new Promise((resolve, reject) => {
    const local = request.action === 'quick' || request.action === 'practice'
    const offline = local && phoneApp()
    const socket = arenaSocket(local)
    socket.binaryType = 'arraybuffer'
    let done = false
    const fail = (reason: string | JoinDenied) => {
      if (done) return
      done = true
      clearTimeout(timeout)
      socket.close()
      reject(typeof reason === 'string' ? new Error(reason) : reason)
    }
    // On phones the first WebGL driver compilation can block event
    // delivery even while the offline worker is already running.
    const timeout = offline
      ? setTimeout(() => fail('The offline game took too long to start.'), OFFLINE_VIEW_TIMEOUT_MS)
      : setTimeout(() => fail('The server took too long to respond.'), 8500)
    signal.addEventListener('abort', () => fail('Cancelled'), { once: true })
    socket.onopen = () => socket.send(JSON.stringify(request))
    socket.onclose = (event) =>
      fail(offline && event?.reason ? event.reason : 'Connection closed. Please try again.')
    socket.onerror = () => fail('Could not reach the game server.')
    socket.onmessage = (e) => {
      const msg = decode(e.data)
      if (done) return
      if (msg.op === 'error') fail(new JoinDenied(msg.message))
      if (msg.op === 'depart') fail(new JoinDenied(msg.reason))
      if (msg.op === 'lobby' || msg.op === 'teams') {
        clearTimeout(timeout)
        const room: WaitingRoom = {
          state: msg.state,
          send: (action) => {
            if (socket.readyState === 1) socket.send(JSON.stringify({ op: 'lobby', action }))
          },
        }
        if (waiting) waiting(room)
        else if (msg.op === 'teams')
          room.send({
            kind: 'team',
            team: preferredSide(msg.state.rules, request.team),
          })
        else room.send({ kind: 'ready', value: true })
        return
      }
      if (msg.op === 'welcome') {
        clearTimeout(timeout)
        done = true
        resolve([socket, msg])
      }
    }
  })
}

export class Session extends MatchConsole implements ActiveView {
  readonly arena: Arena
  readonly commands: ClientCommands
  private readonly live: Prediction
  timings?: { history: FrameHistory; timer: SceneTimer }
  diagnostics(level: number) {
    if (level < 3) {
      this.timings?.timer.reset()
      this.timings = undefined
    } else
      this.timings ??= {
        history: new FrameHistory(),
        timer: new SceneTimer(this.engine.renderer.getContext() as WebGL2RenderingContext),
      }
    this.live.onCorrection = level === 4 ? this.timings?.history.corrected : undefined
  }
  private playback?: Prediction
  review?: Extract<ServerPacket, { op: 'review' }>
  left: () => void = () => {}
  get watching() {
    return !!this.review || this.welcome.watch
  }
  get prediction() {
    return this.playback ?? this.live
  }
  readonly controls: Controls
  readonly field: Field
  readonly instruments: Instruments
  private readonly observer = new ObserverCamera()
  observers: Observer[]
  get followingLeader() {
    return this.observer.followingLeader
  }
  observe(id?: string) {
    if (!this.watching) return
    this.field.roam = undefined
    this.observer.select(id)
    this.change()
  }
  get selected() {
    return this.watching ? (this.observer.target(this.frame.pilots)?.id ?? '') : this.welcome.id
  }
  zoom = 1
  private snapshot = false
  scroll: (n: number) => void = () => {}
  ping = 0
  error = ''
  private events: GameEvent[] = []
  private heartbeat: number
  private closed = false
  private lastUpdate = 0
  private lastFrame = performance.now()
  private matchTime = 0
  constructor(
    readonly engine: Engine,
    private socket: WebSocket,
    readonly welcome: Welcome,
    readonly practice: string,
    readonly update: Update,
    gameCatalog = engine.catalog,
  ) {
    super(welcome.frame.round)
    const { id, frame, rules, settings } = welcome
    const catalog = activeCatalog(gameCatalog, rules, settings)
    this.arena = { rules: { ...rules }, catalog, map: catalog.maps[rules.map] }
    this.commands = new ClientCommands(this, welcome.console)
    this.field = new Field(this.arena, engine.gpu, engine.prefs)
    this.instruments = new Instruments(this.field)
    this.live = new Prediction(this.arena, id, frame, (p) => this.send(p), welcome.paced, welcome.driverPoses)
    this.live.onPreview = (e) => this.events.push(e)
    this.observers = welcome.observers ?? []
    this.controls = new Controls(
      engine.canvas,
      () => engine.prefs,
      (key) => this.shortcut(key),
      () => this.watching,
    )
    this.heartbeat = window.setInterval(() => this.send({ op: 'ping', time: performance.now() }), 1800)
    socket.onmessage = (e) => this.receive(decode(e.data))
    socket.onclose = () => {
      if (this.closed) return
      this.error = this.error || 'Connection to the room was lost.'
      this.show('menu')
    }
    this.send({ op: 'ping', time: performance.now() })
    this.log(
      (welcome.watch ? 'Watching ' : 'Joined ') + this.arena.map.name + '   /   ' + welcome.code,
      '#b5e9ec',
      'server',
    )
    if (!welcome.watch && wantsTouch(engine.prefs)) {
      this.log('Steer with the left stick. Tap the large circle to fire.', '#dcece1', 'server')
      this.log(
        'Tap ↑ to jump, scan to identify, the diamond to use a flag and × to drop.',
        '#dcece1',
        'server',
      )
    } else if (!welcome.watch) {
      const bindings = engine.prefs.bindings
      const key = (a: Action) => keyName(bindings, a)
      const mode = engine.prefs.steering
      this.log(
        'Drive with ' +
          driveKeys(bindings) +
          (mode === 'keys'
            ? '.'
            : mode === 'lock'
              ? ' or click to lock the pointer.'
              : ' or the mouse. Center the pointer to stop.'),
        '#dcece1',
        'server',
      )
      this.log(
        'Fire   ' +
          key('fire') +
          ' or left click      Jump   ' +
          key('jump') +
          '      Drop   ' +
          key('drop') +
          '      Use   ' +
          key('use') +
          '      Identify   ' +
          key('identify') +
          '      Spawn / restart   ' +
          key('restart'),
        '#dcece1',
        'server',
      )
      this.log(
        key('roster') +
          ' for scores, ' +
          key('radar') +
          ' for radar, ' +
          key('console') +
          ' for console and Esc for controls.',
        '#dcece1',
        'server',
      )
    }
    const demo = catalog.flags[practice]?.practice
    if (demo?.hold && this.viewer) {
      const partner = identifyTarget(this.viewer, frame, this.arena)
      if (partner?.bot && dist(this.viewer, partner) <= demo.distance + 0.01) {
        const power = catalog.flags[partner.flag]
        const fire = wantsTouch(engine.prefs) ? 'Tap fire' : 'Press ' + keyName(engine.prefs.bindings, 'fire')
        this.log(
          partner.name +
            ' waits ahead for ' +
            demo.hold +
            's' +
            (power ? ' with ' + power.name : '') +
            '. ' +
            fire +
            ' to try your flag.',
          '#ffdd8d',
          'server',
        )
      }
    }
  }
  get frame() {
    return this.prediction.latest
  }
  get viewer() {
    const selected = this.selected
    const driver = this.prediction.driver
    if (driver && driver.id === selected) return driver
    return this.frame.pilots.find((p) => p.id === selected) ?? this.frame.pilots[0]
  }
  get delayed() {
    return !this.review && performance.now() - this.lastFrame > 1600
  }
  get playTime() {
    return this.matchTime
  }
  show(panel: Panel) {
    this.panel = panel
    this.controls.suspend(panel !== 'race')
    this.change()
  }
  shortcut(key: Shortcut) {
    executeShortcut(this, key)
  }
  takeSnapshot() {
    this.snapshot = true
  }
  fullscreen() {
    if (document.fullscreenEnabled)
      void (
        document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
      ).catch(() => {})
  }
  send(packet: ClientPacket) {
    if (this.socket.readyState === WebSocket.OPEN && this.socket.bufferedAmount < 65536)
      this.socket.send(JSON.stringify(packet))
  }
  private receive(p: ServerPacket) {
    const now = performance.now()
    if (p.op === 'commands') {
      this.commands.load(p)
      this.change()
      return
    }
    if (p.op === 'notice' || p.op === 'chat') {
      const cue = this.message(p, now)
      if (cue) this.engine.sound.message(cue)
      return
    }
    if (p.op === 'settings') {
      Object.assign(this.arena.catalog.physics, p.physics)
      this.arena.map.gravity = p.gravity
      Object.assign(this.arena.rules, p.rules)
      this.change()
      return
    }
    if (p.op === 'depart') {
      if (p.reason === 'Left the room.') {
        this.left()
        return
      }
      this.error = p.reason
      this.show('menu')
      return
    }
    if (p.op === 'observers') {
      this.observers = p.observers
      this.change()
      return
    }
    if (p.op === 'review') {
      if (p.status === 'stop' || p.status === 'load') {
        this.playback = undefined
        this.field.roam = undefined
        this.observer.select()
        this.events.length = 0
      }
      this.lastFrame = now
      this.review = p.status === 'stop' ? undefined : p
      this.change()
      return
    }
    if (p.op === 'frame') {
      this.lastFrame = now
      if (this.acceptReports(p.frame.round, p.frame.reports)) {
        this.matchTime = 0
        if (this.panel === 'scores') this.show('race')
      }
      if (this.review && (!this.playback || p.frame.tick < this.playback.latest.tick)) {
        this.playback = new Prediction(this.arena, '', p.frame, () => {})
        this.events.push(...p.frame.events)
      } else this.events.push(...this.prediction.receive(p.frame, now))
      if (this.events.length > 144) this.events.splice(0, this.events.length - 144)
    } else if (p.op === 'pong') this.ping = Math.round(now - p.time)
    else if (p.op === 'error') {
      this.error = p.message
      this.show('menu')
    }
  }
  context(lost: boolean) {
    this.controls.suspend(lost || this.panel !== 'race')
    this.timings?.timer.reset(lost)
    this.timings?.history.reset()
    if (lost) this.field.invalidate()
    else this.events.length = 0
  }
  resize(w: number, h: number) {
    this.field.resize(w, h)
    // Keep the roster, console and touch controls aligned with the radar
    // on this resize, without waiting for the periodic status refresh.
    if (this.instruments.resize(w, h)) this.change()
  }
  private sendLights = (packet: ClientPacket) => this.send(packet)
  private sceneTime = 0
  draw(renderer: THREE.WebGLRenderer, t: number, dt: number, drawScene = true) {
    const f: Frame =
      this.review && (!this.playback || this.review.status === 'load' || this.review.status === 'pause')
        ? this.prediction.latest
        : this.prediction.sample(
            t * 1000,
            dt,
            (until, grounded) => this.controls.read(this.viewer?.hp === 0, until, grounded),
            this.controls.firePending,
          )
    const selected = this.selected
    const viewer =
      f.pilots.find((p) => p.id === selected) ??
      f.pilots[0] ??
      (this.watching ? this.observer.overview(this.arena) : undefined)
    const now = performance.now()
    if (!viewer) {
      if (now - this.lastUpdate > 120) {
        this.lastUpdate = now
        this.change()
      }
      this.engine.sound.silence()
      return
    }
    if (f.stage === 'play') this.matchTime += dt
    const space = this.field.roam ? 0 : listeningSpace(viewer, this.arena)
    this.engine.sound.listen(space)
    const ambience =
      !this.watching && viewer.hp > 0 && f.stage === 'play'
        ? this.arena.catalog.flags[viewer.flag]?.audio
        : undefined
    this.engine.sound.cover(ambience?.cover, space, viewer.zoned ? ambience?.zoneHum : undefined)
    for (const e of this.events) {
      const cue = this.present(e, f, viewer, now)
      if (cue) this.engine.sound.event(cue)
    }
    this.events.length = 0
    const warning = this.warning(f, viewer, now)
    if (warning !== undefined) this.engine.sound.warning(warning)
    const prefs = this.engine.prefs
    this.sceneTime = Math.min(0.3, this.sceneTime + dt)
    if (drawScene) {
      this.field.headlights.configure(this.watching ? undefined : prefs.headlights, this.sendLights)
      this.field.zoom = this.zoom
      if (this.timings && (!prefs.showFrameTime || !prefs.showFps)) this.diagnostics(0)
      const metrics = this.timings
      if (metrics) {
        const ms = t * 1000
        const gpu = metrics.timer.begin(ms)
        try {
          this.field.draw(renderer, f, viewer, prefs, this.sceneTime)
        } finally {
          metrics.timer.end()
        }
        metrics.history.drawn(
          ms,
          this.engine.pacing.budget,
          performance.now() - now,
          gpu,
          this.engine.pacing.drawSlots,
        )
      } else this.field.draw(renderer, f, viewer, prefs, this.sceneTime)
      const click = this.field.headlights.takeClick()
      if (click !== undefined) this.engine.sound.headlight(click)
      this.sceneTime = 0
      this.instruments.draw(
        viewer,
        f,
        this.watching && this.commands.forcedRadar ? { ...prefs, showRadar: true } : prefs,
        t,
        this.controls.pointer,
        this.watching,
      )
    }
    if (drawScene && this.snapshot) {
      this.snapshot = false
      this.instruments.save(renderer.domElement)
    }
    if (now - this.lastUpdate > 66) {
      this.lastUpdate = now
      this.change()
    }
  }
  dispose() {
    this.closed = true
    this.diagnostics(0)
    this.controls.dispose()
    clearInterval(this.heartbeat)
    this.field.dispose()
    this.instruments.dispose()
    this.socket.close()
  }
}
