import { ObserverCamera } from './observer.js'
import { arenaSocket, phoneApp } from './transport.js'
import { roomCatalog } from '../shared/teams.js'
import { listeningSpace } from './acoustics.js'
import { ClientCommands } from './commands.js'
import { keyName, driveKeys, type Action } from './bindings.js'
import type * as THREE from 'three'
import { executeShortcut } from './shortcuts.js'
import { dist } from '../shared/geometry.js'
import { identifyTarget } from '../shared/vision.js'
import {
  allied,
  OFFLINE_VIEW_TIMEOUT_MS,
  paletteFor,
  type Arena,
  type ClientPacket,
  type Frame,
  type GameEvent,
  type JoinRequest,
  type Pilot,
  type Observer,
  type ServerPacket,
  type WaitingRoom,
} from '../shared/types.js'
import { guidedThreat, worldCue } from './cues.js'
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
export type Panel = 'race' | 'scores' | 'menu' | 'controls' | 'settings' | 'chat'
export interface Message {
  text: string
  name: string
  team: boolean
  time: number
  id: string
  to?: string
}
export type Group = 'all' | 'chat' | 'server' | 'game'
export interface Feed {
  group?: Group
  prefix?: string
  text: string
  color: string
  time: number
  id: number
}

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
            team: msg.state.rules.teams.includes(request.team) ? request.team : msg.state.rules.teams[0],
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

export class Session implements ActiveView {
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
  chatStart = ''
  menuCommands = false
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
  panel: Panel = 'race'
  chat: Message[] = []
  feed: Feed[] = []
  notice?: Feed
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
  group: Group = 'all'
  teamChat = false
  to = ''
  nemesis = ''
  lastTo = ''
  zoom = 1
  private snapshot = false
  scroll: (n: number) => void = () => {}
  ping = 0
  error = ''
  lastKnockout = ''
  change: () => void = () => {}
  private events: GameEvent[] = []
  private heartbeat: number
  private serial = 0
  private closed = false
  private warningAt = -Infinity
  private incoming = false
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
    const { id, frame, rules, settings } = welcome
    const base = roomCatalog(gameCatalog, rules)
    const map = { ...base.maps[rules.map] }
    if (settings) map.gravity = settings.gravity
    const catalog = {
      ...base,
      physics: { ...(settings?.physics ?? base.physics) },
      maps: { ...base.maps, [rules.map]: map },
    }
    this.arena = { rules: { ...rules }, catalog, map }
    this.commands = new ClientCommands(this, welcome.console)
    this.field = new Field(this.arena, !engine.renderer.shadowMap.enabled, engine.gpu.maxTexture)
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
          '      Restart   ' +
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
  log(text: string, color = '#f2eddd', group: Group = 'game', prefix?: string) {
    if (this.commands.matches((prefix ?? '') + ' ' + text)) color = '#ffe06b'
    this.feed.push({ text, color, group, prefix, time: performance.now(), id: ++this.serial })
    if (this.feed.length > 300) this.feed.splice(0, 50)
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
    if (p.op === 'notice') {
      if (p.sender && (!this.engine.prefs.chat || this.commands.blocked.has(p.sender.toLowerCase()))) return
      this.commands.print(p.lines, p.kind === 'error')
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
      if (p.frame.round !== this.frame.round) {
        this.matchTime = 0
        this.incoming = false
        this.warningAt = -Infinity
        this.notice = undefined
        this.log('Round ' + p.frame.round, '#f7df9a', 'server')
        this.zoom = 1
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
    } else if (
      p.op === 'chat' &&
      this.engine.prefs.chat &&
      !this.commands.blocked.has(p.name.toLowerCase())
    ) {
      this.chat = [...this.chat.slice(-50), { ...p, time: now }]
      const actor = this.frame.pilots.find((q) => q.id === p.id)
      const recipient = p.to ? this.frame.pilots.find((q) => q.id === p.to) : undefined
      // Only the server echo confirms delivery. Browsing recipients,
      // cancelling a draft and incoming chats leave the shortcut alone.
      if (p.id === this.welcome.id && p.to) this.lastTo = p.to
      if (p.id !== this.welcome.id) this.engine.sound.message(!!p.to, p.team)
      const sender = p.name
      const prefix = recipient
        ? p.id === this.welcome.id
          ? 'To ' + recipient.name
          : 'From ' + sender
        : p.team
          ? '[Team] ' + sender
          : sender
      this.log(
        p.action ? '* ' + prefix + ' ' + p.text : p.text,
        actor ? paletteFor(this.arena.catalog, actor.team).hud : '#ffffff',
        'chat',
        p.action ? undefined : prefix,
      )
      this.change()
    }
  }
  private event(e: GameEvent, self: Pilot, now: number) {
    const { catalog } = this.arena
    const actor = this.frame.pilots.find((p) => p.id === e.who)
    const other = this.frame.pilots.find((p) => p.id === e.other)
    const mine = e.who === self.id
    const global = e.kind === 'take' || e.kind === 'score' || e.kind === 'charge'
    const distance = dist(e, self)
    if (distance < 240 || global || e.kind === 'beam' || e.kind === 'blast' || e.kind === 'wave') {
      const cue = worldCue(e, self, actor, this.arena, this.engine.prefs.reflections)
      if (cue) this.engine.sound.event(cue)
      this.field.event(e, self, this.engine.prefs)
    }
    const color = paletteFor(catalog, e.team ?? self.team).hud
    const announce = (text: string, hue = color, duration = 2150) => {
      this.log(text, hue)
      this.notice = { text, color: hue, time: now + duration, id: ++this.serial }
    }
    const feed = (text: string, tint = color) => {
      this.log(text, tint)
    }
    if (e.kind === 'blast' && actor && other) {
      if (mine) {
        this.nemesis = other.id
      }
      if (mine) this.lastKnockout = other.id === self.id ? 'Your ricochet' : other.name
      if (e.other === self.id && !mine) announce('Defeated ' + actor.name, '#ffde47', 1240)
      else
        feed(
          other === actor ? actor.name + ' caught a ricochet' : other.name + ' defeated ' + actor.name,
          paletteFor(catalog, other.team).hud,
        )
    }
    if (mine && e.kind === 'spawn') {
      this.lastKnockout = ''
      this.zoom = 1
    }
    if (mine && e.kind === 'door' && e.info === 'blocked') announce('Portal blocked', '#ffca8b', 1150)
    if (mine && e.kind === 'identify') {
      const flag = catalog.flags[other?.flag ?? '']
      const text = other
        ? (e.info === 'lock' ? 'Locked on   ' : '') +
          other.name +
          '   /   ' +
          catalog.teams[other.team].name +
          (flag ? '   /   ' + flag.name + ' (' + flag.code + ')' : '')
        : 'No tank in sight'
      announce(text, other ? paletteFor(catalog, other.team).hud : '#e4f5ee', 1700)
    }
    if (mine && (e.kind === 'grab' || e.kind === 'squall') && e.info) {
      const f = catalog.flags[e.info]
      feed('Picked up ' + f.name + ' (' + f.code + '). ' + f.description, f.color)
    }
    if (mine && e.kind === 'drop') announce('Flag dropped', '#e0f2ff', 1250)
    if (mine && e.kind === 'clean' && e.info && catalog.flags[e.info].sticky)
      announce('Sticky flag cleared', '#7bf9ca')
    if (e.kind === 'score' && actor) announce(catalog.teams[actor.team].name + ' scored!', color, 2650)
    if (e.kind === 'take' && actor) {
      if (mine)
        announce(
          e.team === '*'
            ? this.arena.rules.mode === 'relay'
              ? 'Baton secured'
              : 'Crown secured'
            : 'Banner secured',
          '#ffdb44',
        )
      else if (e.team === self.team) announce(actor.name + ' took your banner', '#ff895e')
      else if (allied(self, actor, this.arena.rules.mode))
        feed(actor.name + (e.team === '*' ? ' has the baton' : ' has a banner'))
    }
    if (e.kind === 'charge' && actor) announce(actor.name + ' charged the baton!', '#ffdd57')
    if (e.kind === 'return' && e.team === self.team) feed('Your banner is back home')
    if ((e.kind === 'join' || e.kind === 'leave') && e.info && !mine && !actor?.bot && !e.who.startsWith('b'))
      feed(e.info + (e.kind === 'join' ? ' joined' : ' left'))
  }
  // An ID request alone is silent for a rival. Play the warning only while
  // a guided shot is in flight against the local pilot. Rate-limit volleys.
  private warning(viewer: Pilot, now: number) {
    const f = this.frame
    if (this.watching || !viewer.hp) {
      this.incoming = false
      return
    }
    const threat = guidedThreat(viewer, f, this.arena)
    if (threat && now - this.warningAt >= 800) {
      this.warningAt = now
      const pan =
        ((threat.x - viewer.x) * Math.cos(viewer.yaw) + (threat.z - viewer.z) * Math.sin(viewer.yaw)) / 36
      this.engine.sound.warning(pan)
      if (!this.incoming) this.log('Guided shot locked on you', '#ffb268')
    }
    this.incoming = !!threat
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
            (until) => this.controls.read(this.viewer?.hp === 0, until),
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
    for (const e of this.events) this.event(e, viewer, now)
    this.events.length = 0
    this.warning(viewer, now)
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
          this.engine.pacing.divisor,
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
