import {
  CommandAPI,
  CommandError,
  requireValue,
  allowed,
  type Rank,
  type CommandInfo,
} from '../../shared/commands.js'
import { teamFlagCode, hasTeam, type CommandIndex, type RoomSettings } from '../../shared/types.js'
import type { Client, Room } from '../rooms.js'
import type { CommandPack, ServerAPI, ServerContext, HostPolicy } from './pack.js'
import { users, rankFor } from './users.js'
import { network, defaults } from './network.js'
import { roomCommands } from './room.js'
import { BanBook, moderation } from './moderation.js'
import { Tapes, recordings } from './recordings.js'
import { Variables, game } from './game.js'
import { Poll, ballots } from './poll.js'

export function createRegistry(pack: CommandPack, active = new Map<string, string>()) {
  const registry = new CommandAPI<ServerContext>()
  for (const install of [users, network, roomCommands, moderation, recordings, game, ballots])
    install(registry)
  // Host-provided capabilities can be selected by JSON definitions too.
  pack.options.configure?.(registry)
  for (const d of pack.definitions) {
    if (d.scope === 'room') registry.register(d)
    else
      registry.register(d, () => {
        throw new CommandError('That action runs locally in the game client.')
      })
  }
  for (const [key, options] of active) pack.extensions.get(key)!.install(registry, options)
  return registry
}
export class RoomConsole {
  private registry: ServerAPI
  private active = new Map<string, string>()
  private budget = new WeakMap<Client, { credit: number; time: number }>()
  readonly grants = new Map<string, Set<string>>()
  readonly history = new Map<string, string[]>()
  readonly reports: string[] = []
  readonly muted = new Set<string>()
  readonly limits = { ...defaults }
  readonly bans: BanBook
  readonly tapes: Tapes
  readonly variables: Variables
  readonly poll: Poll
  debug = 0
  closed = false
  policy: HostPolicy
  constructor(
    readonly room: Room,
    readonly pack: CommandPack,
  ) {
    this.policy = pack.policy()
    this.registry = createRegistry(pack)
    this.bans = new BanBook(this.policy.master)
    this.tapes = new Tapes(room)
    this.variables = new Variables(this)
    this.poll = new Poll(this)
  }
  installed() {
    return [...this.active.keys()]
  }
  toggle(key: string, options?: string) {
    const next = new Map(this.active)
    if (options === undefined) next.delete(key)
    else next.set(key, options)
    // Publish the new set atomically. A duplicate or missing capability
    // cannot leave a room with half its commands uninstalled.
    try {
      this.registry = createRegistry(this.pack, next)
    } catch {
      throw new CommandError(
        'Extension could not be activated. Check for a command name conflict or missing capability.',
      )
    }
    this.active = next
    for (const c of this.room.clients) this.refreshMenu(c)
  }
  describe() {
    return this.registry.describe()
  }
  find(key: string) {
    return this.registry.find(key)
  }
  rank(c: Client) {
    return rankFor(this, c)
  }
  // Only advertise public arguments. Never send account names, bans, reports,
  // credentials or the contents of unidentified pickups as completions.
  private hints({ handler, option }: CommandInfo) {
    switch (handler) {
      case 'variables':
      case 'ballot':
        if (handler === 'variables' || option === 'start') return this.variables.items.map((v) => v.name)
        break
      case 'manual':
      case 'sendPage':
        return Object.keys(this.policy.pages)
      case 'groups':
        if (option === 'perms') return Object.keys(this.policy.groups)
        break
      case 'membership':
        return Object.keys(this.policy.groups).filter((g) => g !== 'everyone')
      case 'plugins':
        if (option === 'load') return [...this.pack.extensions.keys()].filter((n) => !this.active.has(n))
        if (option === 'unload') return this.installed()
        break
      case 'tape':
        if (option === 'replay') return this.tapes.names()
        break
    }
  }
  index(c: Client): CommandIndex {
    const level = this.rank(c)
    const commands = this.describe()
    const completions: NonNullable<CommandIndex['completions']> = {}
    for (const d of commands) {
      if (d.sensitive || !allowed(level, d.level)) continue
      const values = this.hints(d)
      if (!values?.length) continue
      completions[d.name] = { values }
      if ((d.handler === 'variables' && d.option === 'set' && level === 'owner') || d.handler === 'ballot') {
        completions[d.name].switches = this.variables.items
          .filter((v) => typeof v.initial === 'boolean')
          .map((v) => v.name)
      }
    }
    return { level, commands, completions }
  }
  badge(c: Client) {
    if (allowed(this.rank(c), 'admin')) return '@' as const
    if (c.player) return '+' as const
  }
  refreshMenu(c: Client) {
    const pilot = this.room.match.player(c.id)
    if (pilot) pilot.badge = this.badge(c)
    else if (c.watch) this.room.publishObservers()
    this.room.waiting?.update()
    c.send({ op: 'commands', ...this.index(c) })
  }
  blocked(c: Client) {
    return this.bans.reason(c)
  }
  settings(): RoomSettings {
    const { catalog, map, rules } = this.room.match
    return { physics: catalog.physics, gravity: map.gravity, rules }
  }
  broadcast(lines: string[], minimum: Rank = 'player') {
    for (const c of this.room.clients) if (allowed(this.rank(c), minimum)) c.notice(lines)
  }
  private safe(c: Client, run: () => void) {
    try {
      run()
    } catch (e) {
      c.notice(
        [
          e instanceof CommandError
            ? e.message
            : 'Unable to perform the command. See the host configuration.',
        ],
        'error',
      )
      if (!(e instanceof CommandError) && this.debug)
        console.warn('Room command failed in', this.room.code, e instanceof Error ? e.name : 'Error')
    }
  }
  execute(c: Client, line: string, team: boolean, to?: string) {
    const now = performance.now()
    const budget = this.budget.get(c) ?? { time: now, credit: 24 }
    budget.credit = Math.min(24, budget.credit + (now - budget.time) * 0.004)
    budget.time = now
    if (budget.credit < 1) return
    budget.credit--
    this.budget.set(c, budget)
    c.metrics.activity()
    this.safe(c, () => {
      const ctx = { room: this.room, control: this, peer: c, team, to }
      const output = this.registry.execute(line, ctx, this.rank(c))
      if (output) {
        const list = typeof output === 'string' ? [output] : output
        if (list.length) c.notice(list.slice(0, 150).map((s) => s.slice(0, 2048)))
      }
    })
  }
  message(c: Client, text: string, team: boolean, to?: string) {
    this.safe(c, () => this.speak(c, text, team, to))
  }
  canSpeak(c: Client, text: string) {
    requireValue(!this.muted.has(c.account), 'Chat is muted for this account.')
    requireValue(text.trim() && text.length <= 140, 'Use a message of 1 to 140 characters.')
    requireValue(
      !this.policy.words.some((w) => text.toLowerCase().includes(w.toLowerCase())),
      'This room filters that word.',
    )
    const now = performance.now()
    requireValue(now >= c.nextChat, 'Please wait a moment between messages.')
    c.nextChat = now + 650
    c.metrics.activity()
  }
  speak(c: Client, text: string, team = false, to?: string, action = false) {
    const { clients, match } = this.room
    const side = match.player(c.id)?.team
    if (!to && team && side)
      requireValue(hasTeam(side, match.rules.mode), 'No team chat for independent drivers.')
    if (to)
      requireValue(
        [...clients].some((t) => t.id === to),
        'That player is offline.',
      )
    this.canSpeak(c, text)
    for (const other of clients) {
      if (to && other.id !== to && other !== c) continue
      if (!to && team && match.player(other.id)?.team !== side) continue
      if (c.watch && !other.watch && !allowed(this.rank(c), 'admin')) continue
      other.send({
        op: 'chat',
        name: c.name,
        registered: c.player ? true : undefined,
        id: c.id,
        text,
        team: !to && team,
        to,
        action,
      })
    }
  }
  frame(data: Buffer) {
    this.tapes.capture(data)
    this.poll.tick()
    const { catalog, frame } = this.room.match
    for (const e of frame.events) {
      if (e.kind === 'leave') {
        this.history.delete(e.who)
        continue
      }
      const code =
        e.kind === 'grab' || e.kind === 'squall'
          ? catalog.flags[e.info ?? '']?.code
          : e.kind === 'take' && e.team
            ? teamFlagCode(catalog, e.team)
            : undefined
      if (!code) continue
      const list = this.history.get(e.who) ?? []
      list.push(code)
      if (list.length > 12) list.shift()
      this.history.set(e.who, list)
    }
  }
  leave(peer: Client) {
    this.history.delete(peer.id)
    this.tapes.leave(peer)
  }
}
