import { tr } from './i18n.js'
import { MatchStream, opening, type Welcome } from './match-stream.js'
import { arenaSocket, phoneApp } from './transport.js'
import { waitingRoom } from './join.js'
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
  type JoinRequest,
  type ServerPacket,
  type WaitingRoom,
} from '../shared/types.js'
import { MatchConsole, type Panel } from './match-console.js'
import { decode } from '../shared/wire.js'
import type { ActiveView, Engine } from './engine.js'
import { Controls, type Shortcut } from './input.js'
import { FrameHistory } from './frame-rate.js'
import { SceneTimer } from './render/gpu/timing.js'
import { wantsTouch, type Update } from './profile.js'
import { Field } from './render/arena.js'
import { Instruments } from './render/instruments.js'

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
      const hello = opening(msg, !!waiting)
      if (hello) {
        clearTimeout(timeout)
        done = true
        resolve([socket, hello])
      } else if (msg.op === 'lobby' || msg.op === 'teams') {
        clearTimeout(timeout)
        waitingRoom(socket, msg, request.team, waiting)
      }
    }
  })
}

export class Session extends MatchConsole implements ActiveView {
  readonly arena: Arena
  readonly commands: ClientCommands
  private readonly stream: MatchStream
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
    this.stream.live.onCorrection = level === 4 ? this.timings?.history.corrected : undefined
  }
  get review() {
    return this.stream.review
  }
  left: () => void = () => {}
  get watching() {
    return this.stream.watching
  }
  get usingGamepad() {
    return this.controls.usingGamepad
  }
  get prediction() {
    return this.stream.prediction
  }
  readonly controls: Controls
  readonly field: Field
  readonly instruments: Instruments
  get observers() {
    return this.stream.observers
  }
  get followingLeader() {
    return this.stream.observer.followingLeader
  }
  observe(id?: string) {
    if (!this.watching) return
    this.field.roam = undefined
    this.stream.observer.select(id)
    this.change()
  }
  get selected() {
    return this.stream.selected
  }
  zoom = 1
  private snapshot = false
  scroll: (n: number) => void = () => {}
  get ping() {
    return this.stream.ping
  }
  error = ''
  private heartbeat: number
  private closed = false
  private lastUpdate = 0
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
    this.stream = new MatchStream(gameCatalog, welcome, (p) => this.send(p))
    this.arena = this.stream.arena
    this.commands = new ClientCommands(this, welcome.console)
    this.field = new Field(this.arena, engine.gpu, engine.prefs)
    this.instruments = new Instruments(this.field)
    this.stream.onReports = (round, reports) => {
      if (this.acceptReports(round, reports)) {
        this.matchTime = 0
        if (this.panel === 'scores') this.show('race')
      }
    }
    this.stream.onReviewReset = () => {
      this.field.roam = undefined
      this.controls.suspend(true)
      this.controls.suspend(this.panel !== 'race')
    }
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
    if (welcome.entry) this.controls.suspend(true)
    else this.joined()
  }
  private joined() {
    const {
      welcome,
      engine,
      practice,
      arena: { catalog },
    } = this
    const { frame } = welcome
    this.send({ op: 'ping', time: performance.now() })
    this.log(
      tr(welcome.watch ? 'Watching {map}   /   {code}' : 'Joined {map}   /   {code}', {
        map: this.arena.map.name,
        code: welcome.code,
      }),
      '#b5e9ec',
      'server',
    )
    if (!welcome.watch && wantsTouch(engine.prefs)) {
      this.log(tr('Steer with the left stick. Tap the large circle to fire.'), '#dcece1', 'server')
      this.log(
        tr('Tap ↑ to jump, scan to identify, the diamond to use a flag and × to drop.'),
        '#dcece1',
        'server',
      )
    } else if (!welcome.watch) {
      const bindings = engine.prefs.bindings
      const key = (a: Action) => keyName(bindings, a)
      const mode = engine.prefs.steering
      this.log(
        tr(
          mode === 'keys'
            ? 'Drive with {keys}.'
            : mode === 'lock'
              ? 'Drive with {keys} or click to lock the pointer.'
              : 'Drive with {keys} or the mouse. Center the pointer to stop.',
          { keys: driveKeys(bindings) },
        ),
        '#dcece1',
        'server',
      )
      this.log(
        tr(
          'Fire   {fire} or left click      Jump   {jump}      Drop   {drop}      Use   {use}      Identify   {identify}      Spawn / restart   {restart}',
          {
            fire: key('fire'),
            jump: key('jump'),
            drop: key('drop'),
            use: key('use'),
            identify: key('identify'),
            restart: key('restart'),
          },
        ),
        '#dcece1',
        'server',
      )
      this.log(
        tr('{scores} for scores, {radar} for radar, {console} for console and Esc for controls.', {
          scores: key('roster'),
          radar: key('radar'),
          console: key('console'),
        }),
        '#dcece1',
        'server',
      )
    }
    const demo = catalog.flags[practice]?.practice
    if (demo?.hold && this.viewer) {
      const partner = identifyTarget(this.viewer, frame, this.arena)
      if (partner?.bot && dist(this.viewer, partner) <= demo.distance + 0.01) {
        const power = catalog.flags[partner.flag]
        const fire = wantsTouch(engine.prefs)
          ? tr('Tap fire to try your flag.')
          : tr('Press {key} to try your flag.', { key: keyName(engine.prefs.bindings, 'fire') })
        this.log(
          tr(
            power ? '{pilot} waits ahead for {seconds}s with {flag}.' : '{pilot} waits ahead for {seconds}s.',
            { pilot: partner.name, seconds: demo.hold, flag: power ? tr(power.name) : '' },
          ) +
            ' ' +
            fire,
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
    return this.stream.viewer
  }
  get delayed() {
    return this.stream.delayed(performance.now())
  }
  get playTime() {
    return this.matchTime
  }
  show(panel: Panel) {
    this.panel = panel
    this.controls.suspend(!!this.welcome.entry || panel !== 'race')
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
    if (this.welcome.entry && packet.op !== 'lobby') return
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
    if (this.stream.accept(p, now)) {
      if (p.op === 'welcome') {
        if (p.console) this.commands.load(p.console)
        this.controls.suspend(false)
        this.joined()
      }
      if (p.op !== 'frame' && p.op !== 'pong') this.change()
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
    if (p.op === 'error') {
      this.error = p.message
      this.show('menu')
    }
  }
  context(lost: boolean) {
    this.controls.suspend(lost || !!this.welcome.entry || this.panel !== 'race')
    this.timings?.timer.reset(lost)
    this.timings?.history.reset()
    if (lost) this.field.invalidate()
    else this.stream.events.length = 0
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
    const { f, viewer } = this.stream.sample(
      t * 1000,
      dt,
      (until, down, grounded) => this.controls.read(down, until, grounded, this.zoom),
      this.controls.firePending,
      this.controls.usePending,
    )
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
    const cockpit = !this.watching && viewer.hp > 0 && f.stage === 'play'
    this.engine.sound.listen(space, cockpit && !this.field.roam && viewer.zoned)
    const ambience = cockpit ? this.arena.catalog.flags[viewer.flag]?.audio : undefined
    this.engine.sound.cover(ambience?.cover, space, viewer.zoned ? ambience?.zoneHum : undefined)
    for (const e of this.stream.events) {
      const cue = this.present(e, f, viewer, now)
      if (cue) this.engine.sound.event(cue)
    }
    this.stream.events.length = 0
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
