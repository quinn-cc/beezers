import { structureCount } from './catalog.js'
import type { Lobby, PublicServer } from './lobby.js'
import { applyMods, modsRequireApp, type ModRef } from '../shared/mods.js'
import { playableSides, roomCatalog, teamFull } from '../shared/teams.js'
import { starterModel, tankOffer } from '../shared/garage.js'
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
  defaultGoal,
  type JoinRequest,
  type RoomInfo,
  type RoomView,
  type WorldPreview,
  type ServerPacket,
} from '../shared/types.js'
import { encode } from '../shared/wire.js'
import { identifiesFlags } from '../shared/vision.js'
import { quickRules, validateRules } from './catalog.js'
import { Waiting } from './waiting.js'
import { Match } from './match.js'
import { SavedScores } from './saved-scores.js'
import { pilotScore } from '../shared/pilots.js'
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
  allowMods: boolean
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
    gravity: rules.world?.gravity ?? gravity,
    bases,
    buildings: structureCount(map),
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

export function previewRoom(base: Catalog, slot: PublicServer): RoomInfo {
  const { code, title, rules, catalog, mods } = slot
  return {
    code,
    title,
    author: slot.author,
    publicIPs: slot.publicIPs,
    rules,
    mods,
    revision: base.revision,
    private: false,
    world: describeWorld(base, catalog, rules),
    idle: true,
    stage: 'ready',
    humans: 0,
    bots: 0,
    viewers: 0,
    remaining: rules.minutes * 60,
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
  // A player choosing a team can see the public field, but has no pilot,
  // observer slot, chat, vote or command privileges.
  readonly clients = new Set<Client>()
  readonly selecting = new Map<Client, { model: string; canWatch: boolean }>()
  get occupied() {
    return this.clients.size + this.selecting.size > 0
  }
  get connected() {
    return this.selecting.size ? [...this.clients, ...this.selecting.keys()] : this.clients
  }
  observers() {
    return [...this.clients]
      .filter((c) => c.watch)
      .map((c) => ({
        id: c.id,
        name: c.name,
        badge: this.control.badge(c),
      }))
  }
  // Send presence changes separately. Observers have no tank, score,
  // team, collision body or effect on a match's driver capacity.
  publishObservers(except?: Client) {
    if (this.waiting) return
    const observers = this.observers()
    for (const c of this.clients) if (c !== except) c.send({ op: 'observers', observers })
  }
  view(c: Client): RoomView {
    const { frame } = this.match
    return {
      paced: true,
      driverPoses: true,
      settings: this.control.settings(),
      code: this.code,
      id: c.id,
      private: this.unlisted,
      frame: {
        ...frame,
        events: [],
        reports: undefined,
        // Both JSON handshakes use the binary frame's public pickup fields.
        pickups: frame.pickups.map(({ id, x, y, z, cooldown, expires, flight }) => ({
          id,
          x,
          y,
          z,
          cooldown,
          expires,
          flight,
        })),
      },
    }
  }
  roster(peer?: Client, error?: string) {
    if (!this.selecting.size) return
    const state = {
      rules: this.match.rules,
      title: this.title,
      players: this.match.frame.pilots.map(({ id, team, name, bot }) => ({ id, team, name, bot })),
      error,
    }
    // Idle and waiting rooms have no tick stream to refresh their view.
    const preview = !error && (peer || this.waiting || !this.clients.size)
    for (const c of peer ? [peer] : this.selecting.keys())
      c.send({
        op: 'teams',
        state: { ...state, canWatch: this.selecting.get(c)?.canWatch },
        preview: preview ? this.view(c) : undefined,
      })
  }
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
    this.match = new Match(catalog, { ...rules, teams: [...rules.teams] }, randomInt(0x100000000))
    this.match.announce = (message, opponentsOf) => {
      for (const c of this.clients) {
        if (opponentsOf) {
          const pilot = !c.watch && this.match.player(c.id)
          if (!pilot || pilot.team === opponentsOf) continue
        }
        c.notice([message], 'highlight')
      }
    }
    this.match.tell = (pilot, message) => {
      for (const c of this.clients) if (c.id === pilot && !c.watch) c.notice([message], 'highlight')
    }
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
      sideCounts: playableSides(rules).map((team) => {
        const members = frame.pilots.filter((p) => p.team === team)
        const bots = members.filter((p) => p.bot).length
        return { humans: members.length - bots, bots }
      }),
      humans: humans.length,
      bots: frame.pilots.length - humans.length,
      viewers: this.clients.size - humans.length,
      stage: frame.stage,
      remaining: Math.ceil(frame.remaining),
    }
  }
  waitForFirstPaint(client: Client) {
    if (this.joinable || this.loadingView || !this.clients.has(client) || this.match.frame.round !== 1) return
    this.loadingView = true
    return () => {
      if (!this.loadingView) return
      this.loadingView = false
      client.heartbeat = performance.now()
      client.metrics.activity()
    }
  }
  step() {
    if (!this.clients.size || this.waiting || this.loadingView) return
    this.match.advance()
    if (this.match.frame.tick % BROADCAST_EVERY !== 0) return
    // Share one public frame with all clients and recordings. Only build
    // a second snapshot when an active driver is carrying Identify.
    const compress = (identify: boolean) => deflateRawSync(encode(this.match.frame, identify), { level: 1 })
    const snapshot = compress(false)
    let identified: Buffer | undefined
    this.control.frame(snapshot)
    for (const c of this.connected) {
      if (c.socket.bufferedAmount > 2_000_000) {
        c.socket.terminate()
        continue
      }
      if (c.socket.readyState === WebSocket.OPEN && c.socket.bufferedAmount < 125_000) {
        if (this.selecting.has(c)) {
          c.socket.send(snapshot)
          continue
        }
        const driver = !c.watch && this.match.player(c.id)
        const live =
          driver && identifiesFlags(driver, this.match) ? (identified ??= compress(true)) : snapshot
        const packet = this.control.tapes.output(c, live)
        if (packet) c.socket.send(packet)
      }
    }
    this.match.drainEvents()
  }
}

export class Rooms {
  readonly rooms = new Map<string, Room>()
  readonly clients = new Set<Client>()
  // Public listings outlive the simulation when the last driver disconnects.
  private readonly publicScores = new Map<string, SavedScores>()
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
      const now = performance.now()
      for (const scores of this.publicScores.values()) scores.expire(now)
      for (const room of this.rooms.values()) {
        if (room.unlisted) room.match.savedScores?.expire(now)
        if (room.waiting?.expired(now))
          for (const client of room.connected) client.depart('This lobby expired after 15 idle minutes.')
      }
      if (this.community) this.refreshAccounts()
      for (const c of this.clients) {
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
      for (const peer of room.connected) {
        if (peer.player && !service.active(peer.player)) {
          peer.groupAdmin = false
          peer.depart(sessionEnded)
          continue
        }
        if (!peer.player && service.accounts.unavailable(peer.name)) {
          peer.depart(nameClaimed)
          continue
        }
        const pilot = room.match.player(peer.id)
        if (
          pilot &&
          tankOffer(pilot.model) &&
          (!peer.player || !service.garage.owns(peer.player, pilot.model))
        ) {
          pilot.model = starterModel(this.catalog.models)
          peer.notice(['Your tank is no longer unlocked. Switched to the free tank.'], 'info')
          room.waiting?.update()
        }
        const grant = host && peer.player ? service.groups.access(host, peer.player.id) : undefined
        const admin =
          !!grant?.admin || (!room.unlisted && !!peer.player && service.accounts.isAdmin(peer.player.id))
        if (!!peer.groupAdmin !== admin) {
          peer.groupAdmin = admin
          if (room.clients.has(peer)) room.control.refreshMenu(peer)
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
    const slot = this.lobby.servers.get(code)
    const host = room?.hostAccount ?? (slot ? this.community?.owner : undefined)
    const author = slot?.author ?? (host ? this.community?.accounts.displayName(host) : undefined)
    if (room) {
      if (!room.joinable) return
      const info = room.info()
      return { ...info, author, publicIPs: slot?.publicIPs }
    }
    if (!slot) return
    const info = previewRoom(this.catalog, slot)
    info.author = author
    const owner = this.community?.owner
    if (owner && this.community!.groups.restricted(owner)) info.membersOnly = true
    return info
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
    if (!quick && room.match.map.plugins?.includes('score-restore')) {
      room.match.savedScores = this.publicScores.get(code) ?? new SavedScores()
      if (slot) this.publicScores.set(code, room.match.savedScores)
    }
    this.rooms.set(code, room)
    return room
  }
  private enter(code: string, hashes: string[]) {
    const found = this.rooms.get(code)
    const slot = this.lobby.servers.get(code)
    const expected = found?.mods ?? slot?.mods
    if (!expected || (found && !found.joinable)) throw Error('Room not found. Check the code with your host.')
    if (expected.some((mod) => !this.lobby.mods.has(mod.sha256)))
      throw Error('A required mod has been retired. Choose a different room.')
    if (hashes.length !== expected.length || !expected.every((mod, i) => hashes[i] === mod.sha256))
      throw Error('Required mods changed or are missing. Refresh the server list.')
    return found ?? this.create(slot!.rules, { slot })
  }
  private join(c: Client, request: JoinRequest) {
    if (c.room) throw new Error('Already connected.')
    if (request.revision !== this.catalog.revision)
      throw new Error('The host changed the blueprints. Reload the game to join.')
    const { action, model, team, rules } = request
    if (request.chooseTeam && !['join', 'create', 'public'].includes(action))
      throw Error('Team choice is for multiplayer drivers.')
    const name = c.player?.name ?? request.name
    if (/^[+@]/.test(normalizeCallsign(name)))
      throw Error('The + and @ prefixes are reserved for account status.')
    if (c.player && !this.community?.active(c.player)) throw Error(sessionEnded)
    if (!c.player && this.community?.accounts.unavailable(name)) throw Error(registeredName)
    if (request.listed) throw Error('Only the server operator can publish public rooms.')
    if (request.lobby && action !== 'create') throw Error('Waiting rooms are private.')
    const hashes = request.mods ?? []
    if (!c.allowMods && (hashes.length || (request.code && this.lookup(request.code)?.mods.length)))
      throw Error(modsRequireApp)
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
        goal: 0,
        minutes: 0,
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
      const goal = defaultGoal(this.catalog.defaults, mode)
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
    if (!room.occupied && !room.quick && !room.practice) {
      room.hostAccount = room.unlisted
        ? action === 'create'
          ? c.player?.id
          : undefined
        : this.community?.owner
      room.membersOnly = !!room.hostAccount && !!this.community?.groups.restricted(room.hostAccount)
    }
    c.version = request.version
    if (request.chooseTeam && (action !== 'create' || room.match.rules.mode !== 'solo')) {
      this.checkAdmission(c, room)
      c.room = room
      room.selecting.set(c, { model, canWatch: action !== 'create' })
      room.roster(c)
      return
    }
    this.seat(room, c, team, model)
  }
  private checkAdmission(c: Client, room: Room) {
    if (room.mods.some((mod) => !this.lobby.mods.has(mod.sha256)))
      throw Error('A required mod has been retired. Choose a different room.')
    if (c.player && !this.community?.active(c.player)) throw Error(sessionEnded)
    if (!c.player && this.community?.accounts.unavailable(c.name)) throw Error(registeredName)
    if (room.hostAccount && this.community) {
      const rights = this.community.groups.access(room.hostAccount, c.player?.id ?? '')
      if (c.player?.id === room.hostAccount) c.creator = true
      c.groupAdmin =
        rights.admin || (!room.unlisted && !!c.player && this.community.accounts.isAdmin(c.player.id))
      if (room.membersOnly && !rights.permitted && !c.groupAdmin && !c.creator && !c.operator) {
        throw Error(groupRequired)
      }
    }
    if (c.player && [...room.connected].some((peer) => peer !== c && peer.player?.id === c.player?.id))
      throw Error('You are already in this room.')
    const reason = room.control.blocked(c)
    if (reason || room.control.closed) throw Error(reason || 'That room has closed.')
  }
  private seat(room: Room, c: Client, team: string, model: string) {
    // Access, capacity and name ownership can change while the chooser is open.
    this.checkAdmission(c, room)
    // This is the single entry point for human drivers, including deferred
    // team choices and direct socket clients. A stale profile can still play.
    const locked =
      !c.watch && tankOffer(model) && (!c.player || !this.community?.garage.owns(c.player, model))
    if (locked) model = starterModel(this.catalog.models)
    const name = c.name
    if (this.community || room.match.savedScores) {
      // Use the same name comparison as score restoration, even on a
      // standalone host. Check the final guest suffix too, so it cannot
      // impersonate a registered pilot or an observer.
      const taken = new Set([...room.clients].map((p) => normalizeCallsign(p.name)))
      for (const p of room.match.frame.pilots) {
        const handle = normalizeCallsign(p.name)
        if (c.player && p.bot && handle === normalizeCallsign(c.name)) p.name = 'CPU ' + p.id
        else taken.add(handle)
      }
      if (c.player && taken.has(normalizeCallsign(c.name))) throw Error('That pilot is already in the match.')
      for (
        let n = 2;
        !c.player && (taken.has(normalizeCallsign(c.name)) || this.community?.accounts.unavailable(c.name));
        n++
      ) {
        c.name = name.slice(0, 12) + ' ' + n
      }
    }
    let restored: number | undefined
    if (c.watch) {
      // Public observers share only the host-wide connection limit.
      if (room.unlisted && room.info().viewers >= this.limits.observers)
        throw new Error('No observer slots left.')
      const names = new Set(
        [...room.clients]
          .map((p) => p.name.toLowerCase())
          .concat(room.match.frame.pilots.map((p) => p.name.toLowerCase())),
      )
      for (let i = 2; names.has(c.name.toLowerCase()); i++) c.name = name.slice(0, 12) + '-' + i
    } else {
      const p = room.match.add(c.id, c.name, team, model, {
        selection: room.selecting.has(c) ? 'exact' : 'balance',
        start: room.practice ? 'spawn' : 'wait',
      })
      p.badge = room.control.badge(c)
      c.name = p.name
      if (room.match.savedScores?.restore(p, c.player?.id)) restored = pilotScore(p)
      if (!room.waiting) room.match.fill()
      room.match.lesson?.prepare(p, true)
    }
    if (c.watch && !room.waiting && !room.clients.size) room.match.fill()
    c.room = room
    room.selecting.delete(c)
    room.clients.add(c)
    room.roster()
    if (room.waiting) {
      room.match.drainEvents()
      room.waiting.update()
    } else {
      this.welcome(room, c)
      room.match.capture?.announceMode((line) => c.notice([line], 'highlight'))
      if (c.watch) room.publishObservers(c)
    }
    if (restored !== undefined)
      c.notice(['Welcome back! Your score was restored to ' + restored + '.'], 'highlight')
    if (locked) c.notice(['That tank is locked for this pilot. Using the free tank.'], 'info')
  }
  private welcome(room: Room, c: Client) {
    send(c, {
      op: 'welcome',
      ...room.view(c),
      console: room.control.index(c),
      watch: c.watch,
      observers: room.observers(),
      quick: room.quick,
      rules: room.match.rules,
    })
  }
  connect(socket: WebSocket, identity: ReturnType<CommandPack['peer']>, player?: Actor, allowMods = false) {
    const c: Client = {
      id: 'p' + randomBytes(6).toString('hex'),
      socket,
      name: '',
      watch: false,
      allowMods,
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
        // Finish the current room command first, then release the seat
        // without waiting for a remote WebSocket close acknowledgement.
        queueMicrotask(releaseSeat)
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
    const releaseSeat = () => {
      const r = c.room
      if (!r) return
      c.room = undefined
      const selecting = r.selecting.delete(c)
      if (!selecting) {
        const pilot = r.match.savedScores && !c.watch && r.match.player(c.id)
        if (pilot) r.match.savedScores?.save(pilot, c.player?.id)
        r.clients.delete(c)
        r.control.leave(c)
        if (c.watch) r.publishObservers()
      }
      if (!r.occupied) {
        this.rooms.delete(r.code)
        return
      }
      if (selecting && r.waiting?.leader !== c.id) return
      r.match.remove(c.id)
      if (r.waiting) {
        r.match.drainEvents()
        r.waiting.leave(c)
      } else if (r.clients.size) {
        r.match.fill()
        r.match.capture?.announceMode()
      }
      r.roster()
    }
    socket.on('close', () => {
      clearTimeout(timeout)
      this.clients.delete(c)
      releaseSeat()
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
      // Only the initial room definition needs more than the ordinary packet budget.
      if (credit < 0 || binary || (c.room && data instanceof Uint8Array && data.length > 4096)) {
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
          const mismatch =
            !c.room &&
            input &&
            typeof input === 'object' &&
            'op' in input &&
            input.op === 'join' &&
            parsed.error.issues.some((issue) => issue.path[0] === 'version')
          send(c, {
            op: 'error',
            message: mismatch
              ? 'Invalid game version. Update the client and server together or refresh the browser.'
              : 'Invalid request. Refresh the game to update.',
          })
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
          for (const [code, room] of this.rooms) if (!room.occupied) this.rooms.delete(code)
          send(c, {
            op: 'error',
            message: error instanceof Error ? error.message : 'Unable to enter the arena.',
          })
          socket.close(1008)
        }
        return
      }
      if (!c.room) return
      const choice = c.room.selecting.get(c)
      if (choice) {
        if (packet.op !== 'lobby') return
        if (packet.action.kind === 'watch' && choice.canWatch) {
          c.metrics.activity()
          c.watch = true
          try {
            this.seat(c.room, c, '', choice.model)
          } catch (error) {
            c.watch = false
            c.depart(error instanceof Error ? error.message : 'Unable to observe this room.')
          }
          return
        }
        if (packet.action.kind !== 'team') return
        const { team } = packet.action
        if (!playableSides(c.room.match.rules).includes(team)) {
          c.room.roster(c, 'Choose a team in this room.')
          return
        }
        if (teamFull(c.room.match.rules, c.room.match.frame.pilots, team)) {
          c.room.roster(c, 'That team is full. Choose another team.')
          return
        }
        try {
          c.metrics.activity()
          this.seat(c.room, c, team, choice.model)
        } catch (error) {
          c.depart(error instanceof Error ? error.message : 'Unable to join this team.')
        }
        return
      }
      if (c.room.waiting) {
        if (packet.op === 'lobby') {
          const room = c.room
          c.metrics.activity()
          if (room.waiting!.act(c, packet.action, now)) {
            room.waiting = undefined
            room.match.fill()
            room.roster()
            for (const member of room.clients) this.welcome(room, member)
            room.match.capture?.announceMode()
          }
        }
        return
      }
      if (packet.op === 'command') {
        c.room.control.execute(c, packet.line, !!packet.team, packet.to)
        return
      }
      if (packet.op === 'headlights') {
        const pilot = c.room.match.player(c.id)
        if (pilot && !c.room.control.tapes.reviewing(c)) {
          if (packet.mode === 'auto') delete pilot.headlights
          else pilot.headlights = packet.mode
        }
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
