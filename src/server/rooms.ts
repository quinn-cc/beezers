import type { Lobby, PublicServer } from './lobby.js'
import { applyMods, type ModRef } from '../shared/mods.js'
import { roomCatalog } from '../shared/teams.js'
import type { Portal } from './community/portal.js'
import type { Actor } from './community/identity.js'
import {
  nameClaimed,
  membershipEnded,
  sessionEnded,
  normalizeCallsign,
  registeredName,
  groupRequired,
} from '../shared/community.js'
import { randomBytes, randomInt } from 'node:crypto'
import { deflateRawSync } from 'node:zlib'
import { WebSocket } from 'ws'
import type { Catalog, GameConfig, Rules } from '../shared/content.js'
import {
  BROADCAST_EVERY,
  HZ,
  OFFLINE_VIEW_TIMEOUT_MS,
  modeInfo,
  type JoinRequest,
  type RoomInfo,
  type WorldPreview,
  type ServerPacket,
} from '../shared/types.js'
import { encode } from '../shared/wire.js'
import { quickRules, validateRules } from './catalog.js'
import { Waiting } from './waiting.js'
import { Match } from './match.js'
import { TestDrive } from './practice.js'
import { packetSchema } from './protocol.js'

import { RoomConsole } from './commands/console.js'
import type { CommandPack } from './commands/pack.js'
import { Measurements } from './commands/network.js'

export interface Client {
  metrics: Measurements
  account: string
  player?: Actor
  groupAdmin?: boolean
  address: string
  hostname: string
  secure: boolean
  creator: boolean
  operator: boolean
  version: number
  nextAuth: number
  notice: (lines: string[], kind?: 'info' | 'error' | 'chat' | 'highlight') => void
  send: (packet: ServerPacket) => void
  depart: (reason: string) => void
  socket: WebSocket
  id: string
  name: string
  watch: boolean
  room?: Room
  heartbeat: number
  nextChat: number
}
function send(client: Client, packet: ServerPacket) {
  if (client.socket.readyState === WebSocket.OPEN) client.socket.send(JSON.stringify(packet))
}
export function describeWorld(base: Catalog, catalog: Catalog, rules: Rules): WorldPreview {
  const map = catalog.maps[rules.map]
  const { name, description, size, gravity, bases, style } = map
  const local = roomCatalog(catalog, rules)
  return {
    name,
    description,
    size,
    gravity,
    bases,
    buildings: map.blocks.length,
    gates: map.gates.length,
    pickups: map.pickups.length,
    teams: rules.teams.map((id) => ({
      name: local.teams[id].name,
      color: local.palettes[local.teams[id].palette].body,
    })),
    ...(!Object.hasOwn(base.maps, map.id)
      ? {
          sketch: {
            sky: style.sky,
            horizon: style.horizon,
            trim: style.trim,
            tile: style.tile,
            blocks: map.blocks
              .slice(0, 64)
              .map((b): [number, number, number, number, number] => [...b.at, ...b.size, b.yaw]),
          },
        }
      : {}),
  }
}

export class Room {
  waiting?: Waiting
  // Only the phone's own offline worker can set this. A public socket never
  // controls the game clock or extends its heartbeat through the protocol.
  loadingView = false
  hostAccount?: string
  membersOnly = false
  readonly control: RoomConsole
  get unlisted() {
    return this.title === undefined
  }
  get joinable() {
    return !this.quick && !this.practice
  }
  get practice() {
    return this.match.lesson?.power.id ?? ''
  }
  refillAt = 0
  readonly clients = new Set<Client>()
  readonly match: Match
  constructor(
    catalog: Catalog,
    rules: Rules,
    readonly code: string,
    readonly world: WorldPreview,
    readonly mods: ModRef[],
    readonly title: string | undefined,
    commands: CommandPack,
    readonly quick = false,
  ) {
    // Only mutable tuning values are room-local. Share maps' immutable
    // geometry, textures and navigation indices across rooms.
    const local = {
      ...catalog,
      physics: { ...catalog.physics },
      maps: { ...catalog.maps, [rules.map]: { ...catalog.maps[rules.map] } },
    }
    this.match = new Match(local, { ...rules, teams: [...rules.teams] }, randomInt(0x100000000))
    this.control = new RoomConsole(this, commands)
  }
  info(): RoomInfo {
    const { frame, rules, humans } = this.match
    return {
      title: this.title,
      mods: this.mods,
      world: { ...this.world, gravity: this.match.map.gravity },
      revision: this.match.catalog.revision,
      ...(this.waiting
        ? { waiting: { leader: this.waiting.owner?.name ?? '', ready: this.waiting.count } }
        : {}),
      ...(this.membersOnly ? { membersOnly: true } : {}),
      code: this.code,
      private: this.unlisted,
      rules,
      humans: humans.length,
      bots: frame.pilots.length - humans.length,
      viewers: this.clients.size - humans.length,
      stage: frame.stage,
      remaining: Math.ceil(frame.remaining),
    }
  }
  waitForFirstPaint(client: Client) {
    if (!this.quick || this.loadingView || !this.clients.has(client) || this.match.frame.stage !== 'ready')
      return
    this.loadingView = true
    return () => {
      if (!this.loadingView) return
      this.loadingView = false
      client.heartbeat = performance.now()
      client.metrics.activity()
    }
  }
  step() {
    if (this.waiting || this.loadingView) return
    this.match.advance()
    if (this.match.frame.tick % BROADCAST_EVERY !== 0) return
    // Compress one self-contained snapshot per room. Slow receivers can
    // skip it without invalidating a dictionary or a delta chain.
    const snapshot = deflateRawSync(encode(this.match.frame), { level: 1 })
    this.control.frame(snapshot)
    for (const c of this.clients) {
      if (c.socket.bufferedAmount > 2_000_000) {
        c.socket.terminate()
        continue
      }
      if (c.socket.readyState === WebSocket.OPEN && c.socket.bufferedAmount < 125_000) {
        const packet = this.control.tapes.output(c, snapshot)
        if (packet) c.socket.send(packet)
      }
    }
    this.match.drainEvents()
  }
}

export class Rooms {
  readonly rooms = new Map<string, Room>()
  readonly clients = new Set<Client>()
  private timer: ReturnType<typeof setInterval>
  private pulse: ReturnType<typeof setInterval>
  constructor(
    readonly catalog: Catalog,
    readonly limits: GameConfig['limits'],
    readonly commands: CommandPack,
    readonly community: Portal | undefined,
    readonly lobby: Lobby,
  ) {
    if (community) community.changed = () => this.refreshAccounts()
    let last = performance.now(),
      pending = 0
    this.timer = setInterval(
      () => {
        const now = performance.now()
        // Limit catch-up under a long stall. A backlog of seconds would starve
        // the network loop and turn one late frame into many more.
        pending = Math.min(6, pending + ((now - last) * HZ) / 1000)
        last = now
        while (pending >= 1) {
          for (const room of this.rooms.values()) room.step()
          pending--
        }
      },
      1000 / HZ / 2,
    )
    this.pulse = setInterval(() => {
      for (const room of this.rooms.values()) {
        if (room.waiting?.expired(performance.now()))
          for (const client of room.clients) client.depart('This lobby expired after 15 idle minutes.')
      }
      if (this.community) this.refreshAccounts()
      for (const c of this.clients) {
        const now = performance.now()
        // No pings or stale snapshots while a cold WebView compiles shaders.
        // Still reclaim an abandoned solo session if it never paints.
        if (c.room?.loadingView && now - c.heartbeat < OFFLINE_VIEW_TIMEOUT_MS) continue
        if (now - c.heartbeat > 30_000) c.socket.terminate()
        else if (c.socket.readyState === WebSocket.OPEN) {
          const kick = c.room && c.metrics.inspect(c.room.control.limits, c, now)
          if (kick) c.depart(kick)
          else c.socket.ping(c.metrics.ping(now))
        }
      }
    }, 2500)
  }
  private refreshAccounts() {
    const service = this.community
    if (!service) return
    for (const room of this.rooms.values()) {
      if (!room.unlisted) room.hostAccount = service.owner
      const host = room.hostAccount
      const before = room.membersOnly
      room.membersOnly = !!host && service.groups.restricted(host)
      if (before !== room.membersOnly) room.waiting?.update()
      for (const peer of room.clients) {
        if (peer.player && !service.active(peer.player)) {
          peer.groupAdmin = false
          peer.depart(sessionEnded)
          continue
        }
        if (!peer.player && service.accounts.unavailable(peer.name)) {
          peer.depart(nameClaimed)
          continue
        }
        const grant = host && peer.player ? service.groups.access(host, peer.player.id) : undefined
        const admin =
          !!grant?.admin || (!room.unlisted && !!peer.player && service.accounts.isAdmin(peer.player.id))
        if (!!peer.groupAdmin !== admin) {
          peer.groupAdmin = admin
          room.control.refreshMenu(peer)
        }
        if (room.membersOnly && !peer.creator && !peer.operator && !admin && !grant?.permitted)
          peer.depart(membershipEnded)
      }
    }
  }
  close() {
    clearInterval(this.timer)
    clearInterval(this.pulse)
    for (const c of this.clients) c.socket.terminate()
    this.rooms.clear()
  }
  list() {
    return [...this.lobby.servers.keys()].map((code) => this.lookup(code)!)
  }
  lookup(code: string): RoomInfo | undefined {
    const room = this.rooms.get(code)
    if (room) return room.joinable ? room.info() : undefined
    const slot = this.lobby.servers.get(code)
    if (!slot) return
    const { title, rules, catalog, mods } = slot
    const owner = this.community?.owner
    return {
      code,
      title,
      rules,
      mods,
      revision: this.catalog.revision,
      private: false,
      ...(owner && this.community!.groups.restricted(owner) ? { membersOnly: true } : {}),
      world: describeWorld(this.catalog, catalog, rules),
      idle: true,
      stage: 'ready',
      humans: 0,
      bots: 0,
      viewers: 0,
      remaining: rules.minutes * 60,
    }
  }
  private create(
    rules: Rules,
    options: { slot?: PublicServer; quick?: boolean; catalog?: Catalog; mods?: ModRef[] } = {},
  ) {
    const { slot, quick = false } = options
    if (this.rooms.size >= this.limits.rooms) throw new Error('No free rooms. Join an existing match.')
    const catalog = slot?.catalog ?? options.catalog ?? this.catalog
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    let code = slot?.code
    if (!code)
      do {
        code = Array.from(randomBytes(6), (v) => letters[v % letters.length]).join('')
      } while (this.rooms.has(code) || this.lobby.servers.has(code))
    const room = new Room(
      catalog,
      rules,
      code,
      describeWorld(this.catalog, catalog, rules),
      slot?.mods ?? options.mods ?? [],
      slot?.title,
      this.commands,
      quick,
    )
    this.rooms.set(code, room)
    return room
  }
  private enter(code: string, hashes: string[]) {
    const found = this.rooms.get(code)
    const slot = this.lobby.servers.get(code)
    const expected = found?.mods ?? slot?.mods
    if (!expected || (found && !found.joinable)) throw Error('Room not found. Check the code with your host.')
    if (hashes.length !== expected.length || !expected.every((mod, i) => hashes[i] === mod.sha256))
      throw Error('Required mods changed or are missing. Refresh the server list.')
    return found ?? this.create(slot!.rules, { slot })
  }
  private join(c: Client, request: JoinRequest) {
    if (c.room) throw new Error('Already connected.')
    if (request.revision !== this.catalog.revision)
      throw new Error('The host changed the blueprints. Reload the game to join.')
    const { action, model, team, rules } = request
    const name = c.player?.name ?? request.name
    if (/^[+@]/.test(normalizeCallsign(name)))
      throw Error('The + and @ prefixes are reserved for account status.')
    if (c.player && !this.community?.active(c.player)) throw Error(sessionEnded)
    if (!c.player && this.community?.accounts.unavailable(name)) throw Error(registeredName)
    if (request.listed) throw Error('Only the server operator can publish public rooms.')
    if (request.lobby && action !== 'create') throw Error('Waiting rooms are private.')
    const hashes = request.mods ?? []
    if (hashes.length && (action === 'quick' || action === 'practice'))
      throw Error('Quick Play and practice use the base game.')
    let room: Room
    c.name = name
    c.watch = action === 'watch'
    if (action === 'practice') {
      const flag = request.flag
      if (!flag || !Object.hasOwn(this.catalog.flags, flag)) throw new Error('Choose a flag to test.')
      const defaults = this.catalog.defaults
      room = this.create({
        ...defaults,
        mode: 'solo',
        randomSpawn: false,
        goal: 100,
        minutes: 15,
        difficulty: 'rookie',
        flags: 'none',
        capacity: defaults.teams.length,
        fill: defaults.teams.length,
      })
      room.match.lesson = new TestDrive(room.match, this.catalog.flags[flag])
    } else if (action === 'create') {
      if (!rules) throw new Error('Choose room settings first.')
      const packs = hashes.map((hash) => {
        const mod = this.lobby.mods.get(hash)
        if (!mod) throw Error('That mod is unavailable. Refresh the mod bank.')
        return mod
      })
      const catalog = applyMods(
        this.catalog,
        packs.map((m) => m.pack),
      )
      room = this.create(validateRules(catalog, rules), { catalog, mods: packs.map((m) => m.info) })
      if (request.lobby) room.waiting = new Waiting(room, c.id)
    } else if (action === 'quick') {
      const { map, mode } = rules ?? this.catalog.defaults
      const goal = mode === this.catalog.defaults.mode ? this.catalog.defaults.goal : modeInfo[mode].goal
      const defaults = quickRules(this.catalog, map, mode, goal)
      room = this.create(
        { ...defaults, difficulty: rules?.difficulty ?? defaults.difficulty },
        { quick: true },
      )
    } else if (action === 'public') {
      // Compatibility with the public autojoin action. It can only choose a configured server.
      const match = this.list()
        .filter(
          (r) =>
            !r.membersOnly &&
            r.humans < r.rules.capacity &&
            (!rules || (rules.map === r.rules.map && rules.mode === r.rules.mode)) &&
            (!request.code || request.code === r.code) &&
            r.mods.length === hashes.length &&
            r.mods.every((m, i) => m.sha256 === hashes[i]),
        )
        .sort((a, b) => b.humans - a.humans)[0]
      if (!match) throw Error('No matching public server. Choose a server or create a private room.')
      room = this.enter(match.code, hashes)
    } else {
      room = this.enter(request.code ?? '', hashes)
    }
    if (!Object.hasOwn(room.match.catalog.models, model)) throw Error('That model is unavailable.')
    c.creator = action === 'create' || action === 'practice' || room.quick
    if (!room.clients.size && !room.quick && !room.practice) {
      room.hostAccount = room.unlisted
        ? action === 'create'
          ? c.player?.id
          : undefined
        : this.community?.owner
      room.membersOnly = !!room.hostAccount && !!this.community?.groups.restricted(room.hostAccount)
    }
    if (room.hostAccount && this.community) {
      const rights = this.community.groups.access(room.hostAccount, c.player?.id ?? '')
      if (c.player?.id === room.hostAccount) c.creator = true
      c.groupAdmin =
        rights.admin || (!room.unlisted && !!c.player && this.community.accounts.isAdmin(c.player.id))
      if (room.membersOnly && !rights.permitted && !c.groupAdmin && !c.creator && !c.operator) {
        if (!room.clients.size) this.rooms.delete(room.code)
        throw Error(groupRequired)
      }
    }
    if (c.player && [...room.clients].some((peer) => peer.player?.id === c.player?.id))
      throw Error('You are already in this room.')
    c.version = request.version
    const reason = room.control.blocked(c)
    if (reason || room.control.closed) {
      if (!room.clients.size) this.rooms.delete(room.code)
      throw Error(reason || 'That room has closed.')
    }
    if (this.community) {
      // Check the final guest suffix too. A duplicate guest name cannot be
      // used to impersonate a registered pilot or an observer.
      const taken = new Set([...room.clients].map((p) => normalizeCallsign(p.name)))
      for (const p of room.match.frame.pilots) {
        const handle = normalizeCallsign(p.name)
        if (c.player && p.bot && handle === normalizeCallsign(c.name)) p.name = 'CPU ' + p.id
        else taken.add(handle)
      }
      if (c.player && taken.has(normalizeCallsign(c.name))) throw Error('That pilot is already in the match.')
      for (
        let n = 2;
        !c.player && (taken.has(normalizeCallsign(c.name)) || this.community.accounts.unavailable(c.name));
        n++
      ) {
        c.name = name.slice(0, 12) + ' ' + n
      }
    }
    if (c.watch) {
      if (room.info().viewers >= this.limits.observers) throw new Error('No spectator slots left.')
      const names = new Set(
        [...room.clients]
          .map((p) => p.name.toLowerCase())
          .concat(room.match.frame.pilots.map((p) => p.name.toLowerCase())),
      )
      for (let i = 2; names.has(c.name.toLowerCase()); i++) c.name = name.slice(0, 12) + '-' + i
    } else {
      const p = room.match.add(c.id, c.name, team, model)
      p.badge = room.control.badge(c)
      c.name = p.name
      if (!room.waiting) room.match.fill()
      room.match.lesson?.prepare(p, true)
    }
    if (c.watch && !room.waiting && !room.clients.size) room.match.fill()
    c.room = room
    room.clients.add(c)
    if (room.waiting) {
      room.match.drainEvents()
      room.waiting.update()
    } else this.welcome(room, c)
  }
  private welcome(room: Room, c: Client) {
    send(c, {
      op: 'welcome',
      paced: true,
      console: room.control.index(c),
      settings: room.control.settings(),
      code: room.code,
      id: c.id,
      watch: c.watch,
      private: room.unlisted,
      quick: room.quick,
      rules: room.match.rules,
      frame: {
        ...room.match.frame,
        events: [],
        // Welcome uses JSON. Match the allow-list in the binary frame.
        pickups: room.match.frame.pickups.map(({ id, x, y, z, cooldown, expires, flight }) => ({
          id,
          x,
          y,
          z,
          cooldown,
          expires,
          flight,
        })),
      },
    })
  }
  connect(socket: WebSocket, identity: ReturnType<CommandPack['peer']>, player?: Actor) {
    const c: Client = {
      id: 'p' + randomBytes(6).toString('hex'),
      socket,
      name: '',
      watch: false,
      ...identity,
      ...(player ? { player, account: 'u' + player.id, secure: true } : {}),
      metrics: new Measurements(),
      version: 0,
      creator: false,
      operator: !!player && player.id === this.community?.owner,
      nextAuth: 0,
      heartbeat: performance.now(),
      notice: (lines, kind) => send(c, { op: 'notice', kind, lines }),
      send: (packet) => send(c, packet),
      depart: (reason) => {
        send(c, { op: 'depart', reason })
        socket.close(1000)
      },
      nextChat: 0,
    }
    this.clients.add(c)
    const timeout = setTimeout(() => {
      if (!c.room) socket.close(1008, 'Join timeout')
    }, 8000)
    socket.on('pong', (data) => {
      c.heartbeat = performance.now()
      c.metrics.pong(data.toString(), c.heartbeat)
    })
    socket.on('close', () => {
      clearTimeout(timeout)
      this.clients.delete(c)
      if (!c.room) return
      const r = c.room
      r.clients.delete(c)
      r.control.leave(c)
      if (!r.clients.size) {
        this.rooms.delete(r.code)
        return
      }
      r.match.remove(c.id)
      if (r.waiting) {
        r.match.drainEvents()
        r.waiting.leave(c)
      } else r.match.fill()
    })
    socket.on('error', () => socket.terminate())
    let credit = 120,
      last = performance.now(),
      invalid = 0
    socket.on('message', (data, binary) => {
      if (socket.readyState !== WebSocket.OPEN) return
      const now = performance.now()
      credit = Math.min(120, credit + (now - last) * 0.09) - 1
      last = now
      if (credit < 0 || binary) {
        socket.close(1008, 'Invalid packet rate or format')
        return
      }
      let input: unknown
      try {
        input = JSON.parse(data.toString())
      } catch {
        socket.close(1007, 'Expected JSON')
        return
      }
      const parsed = packetSchema.safeParse(input)
      if (!parsed.success) {
        if (!c.room || ++invalid >= 5) {
          send(c, { op: 'error', message: 'Invalid request. Refresh the game to update.' })
          socket.close(1008)
        }
        return
      }
      const packet = parsed.data
      if (packet.op === 'join') {
        try {
          this.join(c, packet)
          clearTimeout(timeout)
        } catch (error) {
          // Join is synchronous. An admission failure must not leave an empty simulation running.
          for (const [code, room] of this.rooms) if (!room.clients.size) this.rooms.delete(code)
          send(c, {
            op: 'error',
            message: error instanceof Error ? error.message : 'Unable to enter the arena.',
          })
          socket.close(1008)
        }
        return
      }
      if (!c.room) return
      if (c.room.waiting) {
        if (packet.op === 'lobby') {
          const room = c.room
          c.metrics.activity()
          if (room.waiting!.act(c, packet.action, now)) {
            room.waiting = undefined
            room.match.fill()
            for (const member of room.clients) this.welcome(room, member)
          }
        }
        return
      }
      if (packet.op === 'command') {
        c.room.control.execute(c, packet.line, !!packet.team, packet.to)
        return
      }
      if (packet.op === 'refill') {
        if (c.room.control.tapes.reviewing(c)) return
        const g = c.room.match,
          p = g.player(c.id)
        if (p && p.hp > 0 && g.lesson && g.frame.stage === 'play' && c.room.refillAt <= now) {
          c.room.refillAt = now + 500
          g.lesson.prepare(p, false)
        }
      } else if (packet.op === 'input') {
        if (!c.watch && !c.room.control.tapes.reviewing(c)) {
          if (
            packet.drive ||
            packet.turn ||
            packet.fire ||
            packet.jump ||
            packet.drop ||
            packet.dash ||
            packet.pass ||
            packet.use ||
            packet.identify
          )
            c.metrics.activity()
          c.room.match.input(c.id, packet)
        }
      } else if (packet.op === 'ping') send(c, { op: 'pong', time: packet.time })
      else if (packet.op === 'chat') {
        if (packet.text.startsWith('/') && !packet.text.startsWith('//'))
          c.room.control.execute(c, packet.text, packet.team, packet.to)
        else c.room.control.message(c, packet.text.replace(/^\/\//, '/'), packet.team, packet.to)
      }
    })
  }
}
