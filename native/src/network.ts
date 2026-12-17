import { ObserverCamera } from '../../src/client/observer.js'
import { activeCatalog } from '../../src/shared/world.js'
import { preferredSide } from '../../src/shared/teams.js'
import { lineupRules } from '../../src/shared/layout.js'
import { WebSocket } from 'ws'
import { gameHeaders } from './signin.js'
import { discover } from './discovery.js'
import { decode } from '../../src/shared/wire.js'
import { Prediction } from '../../src/client/prediction.js'
import type { Catalog } from '../../src/shared/content.js'
import {
  PROTOCOL,
  defaultGoal,
  type ServerPacket,
  type WaitingRoom,
  type JoinRequest,
  type Arena,
  type ClientPacket,
  type GameEvent,
  type BattleReport,
  type Frame,
  type Observer,
  type Commands,
  type CommandIndex,
} from '../../src/shared/types.js'
import type { Prefs } from '../../src/client/profile.js'
import { content, bundled, home } from './platform.js'
import { resolve } from 'node:path'

export type Welcome = Extract<ServerPacket, { op: 'welcome' }>
import { selectedCatalog } from './mods.js'
export type Action = JoinRequest['action']
export function endpoint(server?: string) {
  return discover(server, {
    content,
    root: bundled ? resolve(home, 'web') : resolve('dist/web'),
    bundledWorker: bundled ? resolve(home, 'mod-worker.cjs') : undefined,
  })
}
export type Endpoint = Awaited<ReturnType<typeof endpoint>> & { auth?: string }
export function requestFor(
  c: Catalog,
  p: Prefs,
  action: Action,
  code = '',
  flag = '',
  fill?: number,
): JoinRequest {
  const mode = p.mode
  const msg: JoinRequest = {
    op: 'join',
    version: PROTOCOL,
    revision: c.revision,
    name: p.name,
    team: p.team,
    model: p.model,
    action,
  }
  if (action === 'create' || action === 'quick' || action === 'public') {
    msg.rules = {
      ...c.defaults,
      map: p.map,
      difficulty: p.difficulty,
      mode,
      ...lineupRules(c, c.maps[p.map]),
      goal: defaultGoal(c.defaults, mode),
      fill: fill ?? c.defaults.fill,
    }
  }
  if (action === 'join' || action === 'watch') msg.code = code.toUpperCase()
  if (action === 'practice') msg.flag = flag
  return msg
}
export class Room {
  readonly arena: Arena
  readonly prediction: Prediction
  private lastPing = -Infinity
  readonly events: GameEvent[] = []
  readonly reports: BattleReport[] = []
  readonly notices: ServerPacket[] = []
  ended = ''
  lastFrame = performance.now()
  ping = 0
  readonly observer = new ObserverCamera()
  observers: Observer[]
  get selected() {
    return this.hello.watch ? (this.observer.target(this.prediction.latest.pilots)?.id ?? '') : this.hello.id
  }
  commands?: CommandIndex
  constructor(
    private socket: WebSocket,
    catalog: Catalog,
    readonly hello: Welcome,
  ) {
    const { frame, rules, settings } = hello
    const active = activeCatalog(catalog, rules, settings)
    this.arena = { map: active.maps[rules.map], rules: { ...rules }, catalog: active }
    this.commands = hello.console
    this.observers = hello.observers ?? []
    this.prediction = new Prediction(
      this.arena,
      hello.id,
      frame,
      (p) => this.send(p),
      hello.paced,
      hello.driverPoses,
    )
    this.prediction.onPreview = (e) => this.events.push(e)
  }
  send(p: ClientPacket) {
    if (this.socket.readyState === WebSocket.OPEN && this.socket.bufferedAmount < 65536)
      this.socket.send(JSON.stringify(p))
  }
  receive(p: ServerPacket) {
    switch (p.op) {
      case 'frame':
        if (p.frame.reports) {
          this.reports.push(...p.frame.reports)
          if (this.reports.length > 300) this.reports.splice(0, this.reports.length - 300)
        }
        this.events.push(...this.prediction.receive(p.frame, (this.lastFrame = performance.now())))
        if (this.events.length > 144) this.events.splice(0, this.events.length - 144)
        break
      case 'observers':
        this.observers = p.observers
        break
      case 'commands':
        this.commands = p
        break
      case 'pong':
        this.ping = Math.round(performance.now() - p.time)
        break
      case 'depart':
        this.ended = p.reason
        break
      case 'settings':
        Object.assign(this.arena.rules, p.rules)
        Object.assign(this.arena.catalog.physics, p.physics)
        this.arena.map.gravity = p.gravity
        break
      default:
        if (this.notices.length >= 100) this.notices.shift()
        this.notices.push(p)
    }
  }
  pingNow() {
    const time = performance.now()
    if (time - this.lastPing > 1800) {
      this.lastPing = time
      this.send({ op: 'ping', time })
    }
  }
  sample(
    time: number,
    dt: number,
    read: (until: number, dead: boolean, grounded: boolean) => Commands,
    firePending = false,
  ) {
    const selected = this.selected
    const dead = this.prediction.latest.pilots.find((p) => p.id === selected)?.hp === 0
    const f: Frame = this.prediction.sample(
      time,
      dt,
      (until, grounded) => read(until, dead, grounded),
      firePending,
    )
    const viewer =
      f.pilots.find((p) => p.id === selected) ??
      f.pilots[0] ??
      (this.hello.watch ? this.observer.overview(this.arena) : undefined)
    return { f, viewer }
  }
  leave() {
    this.socket.close()
  }
}
export async function connect(
  e: Endpoint,
  req: JoinRequest,
  signal?: AbortSignal,
  waiting?: (lobby: WaitingRoom) => void,
) {
  const catalog = selectedCatalog(e.catalog, req.mods)
  return new Promise<Room>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Join cancelled'))
      return
    }
    const socket = new WebSocket(e.url.replace(/^http/, 'ws') + '/arena', {
      headers: gameHeaders(e),
      maxPayload: 2_097_152,
      perMessageDeflate: false,
    })
    socket.binaryType = 'arraybuffer'
    let room: Room | undefined
    const fail = (reason: string) => {
      clearTimeout(timer)
      if (room) room.ended ||= reason
      else reject(new Error(reason))
      socket.close()
    }
    const timer = setTimeout(() => fail('Server did not answer'), 9000)
    const cancel = () => fail('Join cancelled')
    signal?.addEventListener('abort', cancel, { once: true })
    socket.on('close', () => signal?.removeEventListener('abort', cancel))
    socket.on('open', () => socket.send(JSON.stringify(req)))
    socket.on('error', (err) => fail(err.message))
    socket.on('close', () => fail('Connection closed'))
    socket.on('message', (msg, binary) => {
      try {
        const p = decode(binary ? (msg as ArrayBuffer) : msg.toString())
        if (room) room.receive(p)
        else if (p.op === 'error') fail(p.message)
        else if (p.op === 'depart') fail(p.reason)
        else if (p.op === 'lobby' || p.op === 'teams') {
          clearTimeout(timer)
          const next: WaitingRoom = {
            state: p.state,
            send: (action) => {
              if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ op: 'lobby', action }))
            },
          }
          if (waiting) waiting(next)
          else if (p.op === 'teams')
            next.send({
              kind: 'team',
              team: preferredSide(p.state.rules, req.team),
            })
          else next.send({ kind: 'ready', value: true })
        } else if (p.op === 'welcome') {
          clearTimeout(timer)
          signal?.removeEventListener('abort', cancel)
          room = new Room(socket, catalog, p)
          resolve(room)
        }
      } catch (error) {
        fail(String(error))
      }
    })
  })
}
