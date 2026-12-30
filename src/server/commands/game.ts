import { insideCover } from '../../shared/motion.js'
import { freeFlagSlot } from '../../shared/flag-pairs.js'
import { pilotScore } from '../../shared/pilots.js'
import { fitShotSlots } from '../../shared/launch.js'
import { allowed, requireValue, syntax, wildcard } from '../../shared/commands.js'
import { configSchema, mapSchema, rulesSchema, type Physics, type Rules } from '../../shared/content.js'
import { alive, teamFlagCode, ROUND_READY } from '../../shared/types.js'
import type { Room } from '../rooms.js'
import type { RoomConsole } from './console.js'
import type { ServerAPI } from './pack.js'
import { member } from './users.js'

type Setting = {
  name: string
  initial: number | boolean
  current: () => number | boolean
  prepare: (text?: string) => () => void
}
// Whitelist individual tunables. Never use an arbitrary client-supplied
// property name to write to the room, catalog or an environment variable.
export class Variables {
  readonly items: Setting[] = []
  constructor(private readonly control: RoomConsole) {
    const {
      map,
      catalog: { physics },
      rules,
      frame,
    } = control.room.match
    const initialWorld = rules.world
    const bind = <T extends object, K extends keyof T>(
      name: string,
      obj: T,
      key: K,
      check: { safeParse: (n: unknown) => { success: boolean } },
      scale = 1,
      worldKey?: keyof Physics | 'gravity',
    ) => {
      const initial = obj[key] as number | boolean
      const current = () => (typeof initial === 'boolean' ? (obj[key] as boolean) : Number(obj[key]) * scale)
      const prepare = (text?: string) => {
        const n =
          text === undefined
            ? initial
            : typeof initial === 'boolean'
              ? /^(on|true|yes|1)$/i.test(text)
                ? true
                : /^(off|false|no|0)$/i.test(text)
                  ? false
                  : null
              : Number(text) / scale
        requireValue(
          n !== null && text !== '' && check.safeParse(n).success,
          'Value is out of range for ' + name + '.',
        )
        return () => {
          obj[key] = n as T[K]
          // Keep discovery, partner listings and the live rules in sync.
          // A reset must restore the sparse preset without mutating it.
          if (worldKey) {
            const world = { ...rules.world, [worldKey]: n }
            if (n === initial && initialWorld?.[worldKey] === undefined) delete world[worldKey]
            if (Object.keys(world).length) rules.world = world
            else delete rules.world
          }
          for (const pilot of frame.pilots) {
            if (key === 'slots') fitShotSlots(pilot, control.room.match)
            if (key === 'health') pilot.hp = Math.min(pilot.hp, physics.health)
          }
        }
      }
      this.items.push({
        name,
        current,
        initial: typeof initial === 'boolean' ? initial : initial * scale,
        prepare,
      })
    }
    const physicsKeys: Record<keyof Physics, string> = {
      speed: '_tankSpeed',
      maxSlope: '_maxSlope',
      reverse: '_reverseSpeed',
      acceleration: '_tankAcceleration',
      turnAcceleration: '_turnAcceleration',
      turn: '_tankAngVel',
      jump: '_jumpVelocity',
      dashCooldown: '_dashCooldown',
      slots: '_maxShots',
      manualRestart: '_manualRestart',
      respawn: '_respawnTime',
      protection: '_spawnProtection',
      shotSpeed: '_shotSpeed',
      shotRadius: '_shotRadius',
      inheritVertical: '_inheritVertical',
      shotRange: '_shotRange',
      reload: '_reloadTime',
      health: '_tankHealth',
      returnTime: '_flagReturnTime',
      carrySpeed: '_flagSpeed',
    }
    for (const k of Object.keys(physicsKeys) as (keyof Physics)[])
      bind(physicsKeys[k], physics, k, configSchema.shape.physics.shape[k], 1, k)
    const rule = (name: string, k: keyof Rules, scale = 1) =>
      bind(name, rules, k, rulesSchema.shape[k], scale)
    rule('_randomSpawn', 'randomSpawn')
    rule('_jumping', 'jump')
    rule('_friendlyFire', 'friendlyFire')
    rule('_ricochet', 'ricochet')
    rule('_scoreLimit', 'goal')
    rule('_timeLimit', 'minutes', 60)
    bind('_gravity', map, 'gravity', mapSchema.shape.gravity, -1, 'gravity')
  }
  match(key = '*') {
    const s = key.toLowerCase()
    const hits = this.items.filter((d) => wildcard(d.name, s) || wildcard(d.name, '_' + s))
    requireValue(hits.length, 'No matching room variables.')
    return hits
  }
  prepare(key: string, text?: string) {
    const hits = this.match(key)
    requireValue((text === undefined && key === '*') || hits.length === 1, 'Select one variable.')
    const changes = hits.map((d) => d.prepare(text))
    return () => {
      const { match } = this.control.room
      const wasTimed = match.rules.minutes > 0
      for (const apply of changes) apply()
      if (match.frame.stage === 'play' && wasTimed !== match.rules.minutes > 0) {
        match.frame.remaining = match.rules.minutes * 60
        match.paused = false
      }
      for (const c of this.control.room.connected) c.send({ op: 'settings', ...this.control.settings() })
      this.control.room.roster()
      this.control.broadcast([
        'Room settings · ' +
          (hits.length === 1 ? hits[0].name + ' = ' + hits[0].current() : 'defaults restored'),
      ])
    }
  }
}
export function resetFlags(room: Room, key = 'all', noTeam = false) {
  const { frame, flags, goals, catalog } = room.match
  const all = key === 'all' || key === '*',
    free = key === 'unused'
  const teams = goals.resetMatching(
    (b) =>
      !noTeam &&
      (all ||
        key === 'team' ||
        (free && !b.owner) ||
        key === teamFlagCode(catalog, b.team).toLowerCase() ||
        key === b.team),
  )
  const match = (id: string) => id === key || catalog.flags[id]?.code.toLowerCase() === key
  const index = /^#?\d+$/.test(key) ? Number(key.replace(/^#/, '')) : -1
  let held = 0
  for (const p of frame.pilots)
    for (const item of [...flags.held(p)]) {
      if (!all && !match(item.flag) && item.id !== index) continue
      flags.release(p, item.flag)
      p.handoff = 0.5
      held++
    }
  if (all) return flags.reset()
  const powers = flags.resetMatching((x) => free || match(x.flag) || x.id === index)
  requireValue(free || powers + held + teams, 'No matching flags in play.')
}
export function game(api: ServerAPI) {
  api.provide('variables', ({ context: { control, peer }, args, definition }) => {
    const [key, value] = args
    const reset = definition.option === 'reset'
    if (!reset && !value && args.length < 2)
      return control.variables
        .match(key)
        .map(
          (d) => d.name + ' = ' + d.current() + (d.current() === d.initial ? '' : ' · default ' + d.initial),
        )
    requireValue(allowed(control.rank(peer), 'owner'), 'Requires owner access to change room variables.')
    requireValue(key && args.length === (reset ? 1 : 2), syntax(definition))
    control.variables.prepare(key, value)()
  })
  api.provide('clock', ({ context: { control, room }, definition, args }) => {
    const m = room.match,
      f = m.frame,
      op = (definition.option === 'modify' ? args.join('') : (args[0] ?? '')).toLowerCase()
    if (definition.option === 'finish') {
      m.finishRound()
      control.broadcast(['The owner ended this round.'])
      return
    }
    if (f.stage === 'play' && (definition.option === 'modify' || op === 'pause' || op === 'resume'))
      requireValue(m.rules.minutes > 0, 'This round has no time limit.')
    if (definition.option === 'modify') {
      requireValue(/^[+-]\d{1,4}$/.test(op) && f.stage !== 'over', syntax(definition))
      f.remaining = Math.min(7200, Math.max(0, f.remaining + Number(op)))
    } else if (op === 'pause' || op === 'resume') {
      requireValue(f.stage !== 'over', 'The round has ended.')
      m.paused = op === 'pause'
    } else if (op === 'cancel') {
      requireValue(f.stage === 'ready', 'There is no countdown to cancel.')
      f.stage = 'play'
      f.remaining = m.rules.minutes * 60
      m.paused = m.rules.minutes > 0
      control.broadcast([
        m.paused
          ? 'Countdown cancelled. Practice continues with the clock stopped.'
          : 'Countdown cancelled. Play continues with no time limit.',
      ])
      return
    } else {
      const n = op ? Number(op) : ROUND_READY
      requireValue(Number.isInteger(n) && n >= 0 && n <= 120, syntax(definition))
      m.countdown(n)
    }
    control.broadcast([
      (f.stage === 'ready' ? 'Countdown' : 'Round clock') +
        (m.paused ? ' paused' : '') +
        ' · ' +
        Math.ceil(f.remaining) +
        ' seconds',
    ])
  })
  api.provide('handicap', ({ context: { room } }) => [
    'Handicap mode is off. All drivers start with the same performance.',
    ...room.match.frame.pilots.map((p) => p.name + ' · ' + pilotScore(p) + ' net · 0% handicap'),
  ])
  api.provide('flags', ({ context: { room, control, peer }, args, definition }) => {
    const { frame, goals, catalog, flags } = room.match
    const [op, key, code, last] = args.map((s) => s.toLowerCase())
    if (op === 'show') {
      requireValue(args.length === 1, syntax(definition))
      const rows = [
        ...goals.lifted.map((b) => teamFlagCode(catalog, b.team) + ' · lifted'),
        ...flags.lifted.map((p) => '#' + p.id + ' ' + catalog.flags[p.flag].code + ' · lifted'),
        ...frame.teamFlags.map(
          (b) =>
            teamFlagCode(catalog, b.team) +
            ' · ' +
            (room.match.player(b.owner)?.name ?? (b.reset ? 'returning' : 'home')),
        ),
        ...frame.pickups.map(
          (p) =>
            '#' +
            p.id +
            ' ' +
            catalog.flags[p.flag].code +
            ' · ' +
            [p.x, p.z, p.y].map(Math.round).join(' ') +
            (p.cooldown ? ' · cooling' : p.expires !== undefined ? ' · dropped' : ' · ready'),
        ),
        ...frame.pilots.flatMap((p) =>
          flags
            .held(p)
            .map((item) => '#' + item.id + ' ' + catalog.flags[item.flag].code + ' · carried by ' + p.name),
        ),
      ]
      return rows.length ? rows : 'No flags in this room.'
    }
    if (op === 'reset') {
      requireValue(
        args.length <= 2 || (args.length === 3 && code === 'noteam' && ['all', 'unused', '*'].includes(key)),
        'Use /flag reset [all, unused, team, code or #ID] [noteam].',
      )
      resetFlags(room, key, code === 'noteam')
      return 'Flags reset · ' + (key ?? 'all')
    }
    if (op === 'up') {
      requireValue(args.length === 1, syntax(definition))
      flags.lift()
      goals.lift()
      return 'Flags lifted. Use /flag reset to bring them back.'
    }
    requireValue(key && ['give', 'take', 'drop'].includes(op), syntax(definition))
    const pilot = member(room, args[1]).pilot
    requireValue(pilot && alive(pilot), 'Choose a living tank.')
    const current = frame.teamFlags.find((b) => b.owner === pilot.id)
    const newest = flags.held(pilot).at(-1)
    const clear = (drop = false) => {
      if (current) {
        if (drop) goals.release(pilot)
        else goals.home(current)
      } else if (newest) flags.release(pilot, newest.flag, drop)
      pilot.handoff = 0.75
    }
    if (op !== 'give') {
      requireValue(args.length === 2, syntax(definition))
      requireValue(current || pilot.flag, 'That tank carries no flag.')
      requireValue(
        op !== 'drop' || !insideCover(pilot, room.match),
        'Drive clear of the building before dropping the flag.',
      )
      const label = current ? teamFlagCode(catalog, current.team) : catalog.flags[newest!.flag].code
      clear(!insideCover(pilot, room.match))
      if (op === 'drop') return pilot.name + ' dropped the flag.'
      control.broadcast([peer.name + ' took ' + label + ' from ' + pilot.name + '.'], 'admin')
      return
    }
    requireValue(code, 'Choose a flag code or #ID.')
    requireValue(args.length === 3 || (args.length === 4 && last === 'force'), syntax(definition))
    const item = frame.pickups.find(
      (i) =>
        !i.cooldown &&
        ('#' + i.id === code || i.flag === code || catalog.flags[i.flag].code.toLowerCase() === code),
    )
    const teamFlag = frame.teamFlags.find((b) => teamFlagCode(catalog, b.team).toLowerCase() === code)
    requireValue(item || teamFlag, 'Unknown or unavailable flag.')
    requireValue(!teamFlag || goals.canCarry(pilot), 'Rogues cannot carry team objectives.')
    requireValue(!teamFlag?.owner || last === 'force', 'The flag is held. Use force to transfer it.')
    if (room.match.map.plugins?.includes('double-flags')) {
      requireValue(
        !item || !flags.held(pilot).some((held) => held.flag === item.flag),
        'That tank already carries this power.',
      )
      if ((teamFlag && current) || !freeFlagSlot(pilot, room.match)) {
        requireValue(last === 'force', 'No free flag slot. Drop a flag first or use force.')
        clear()
      }
    } else clear()
    if (item) flags.collect(pilot, item)
    else if (teamFlag) goals.assign(teamFlag, pilot)
    return 'Gave ' + code.toUpperCase() + ' to ' + pilot.name + '.'
  })
}
