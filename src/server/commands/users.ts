import { createHash, timingSafeEqual } from 'node:crypto'
import {
  CommandError,
  requireValue,
  syntax,
  allowed,
  wildcard,
  ranks,
  type Rank,
} from '../../shared/commands.js'
import type { Room, Client } from '../rooms.js'
import type { Pilot } from '../../shared/types.js'
import type { ServerAPI } from './pack.js'
import type { RoomConsole } from './console.js'
export type Member = { id: string; name: string; pilot?: Pilot; client?: Client; slot: number }
export function members(room: Room): Member[] {
  const byId = new Map(Array.from(room.clients, (p) => [p.id, p]))
  const people: Member[] = room.match.frame.pilots.map((p, i) => ({
    id: p.id,
    name: p.name,
    pilot: p,
    client: byId.get(p.id),
    slot: i,
  }))
  for (const c of room.clients)
    if (c.watch) people.push({ id: c.id, name: c.name, client: c, slot: people.length })
  return people
}
export function member(room: Room, token = '') {
  const all = members(room)
  const name = token.toLowerCase()
  let target = all.find((p) => p.id === token || '#' + p.slot === token || p.name.toLowerCase() === name)
  if (!target && name && !name.startsWith('#')) {
    const found = all.filter((p) => p.name.toLowerCase().startsWith(name))
    if (found.length > 1)
      throw new CommandError('Ambiguous callsign. Use #slot or a full name in double quotes.')
    target = found[0]
  }
  requireValue(target, 'No such player. Use a callsign or #slot.')
  return target
}
export function authorizeTarget(control: RoomConsole, issuer: Client, target: Member) {
  if (!target.client || target.client === issuer) return
  const rank = control.rank(target.client)
  requireValue(
    !target.client.operator &&
      !target.client.creator &&
      ranks.indexOf(rank) < ranks.indexOf(control.rank(issuer)),
    'That player has protected access.',
  )
}
function printable(n: number) {
  return (
    String(Math.floor(n / 3600)).padStart(2, '0') +
    ':' +
    String(Math.floor(n / 60) % 60).padStart(2, '0') +
    ':' +
    String(Math.floor(n % 60)).padStart(2, '0')
  )
}
function digest(key: string) {
  return createHash('sha256').update(key).digest()
}
export function memberships(control: RoomConsole, peer?: Client) {
  const groups = new Set(['everyone'])
  if (peer) {
    if (peer.creator || peer.operator) groups.add('owner')
    const { users } = control.policy
    if (Object.hasOwn(users, peer.account))
      for (const group of users[peer.account]) groups.add(group.toLowerCase())
    for (const group of control.grants.get(peer.account) ?? []) groups.add(group)
  }
  return groups
}
export function rankFor(control: RoomConsole, peer: Client): Rank {
  let level: Rank = peer.groupAdmin ? 'admin' : 'player'
  for (const group of memberships(control, peer)) {
    if (!Object.hasOwn(control.policy.groups, group)) continue
    const r = control.policy.groups[group]
    if (r && allowed(r, level)) level = r
  }
  return level
}
export function users(api: ServerAPI) {
  api.provide(
    'auth',
    ({ args, context: { control, peer } }) => {
      requireValue(peer.secure, 'Use a local connection or a secure host to sign in.')
      requireValue(peer.nextAuth <= performance.now(), 'Wait before trying to sign in again.')
      peer.nextAuth = performance.now() + 3000
      const secret = control.pack.ownerPassword
      requireValue(secret, 'This host has no owner password configured.')
      requireValue(timingSafeEqual(digest(args.join(' ')), digest(secret)), 'Authentication failed.')
      peer.operator = true
      control.refreshMenu(peer)
      return 'Authenticated as a host operator.'
    },
    { sensitive: true },
  )
  api.provide('stats', ({ args, definition, context: { control, room } }) => {
    const list = args.length ? [member(room, args.join(' '))] : members(room)
    return list.map(({ name, id, client: c, pilot }) => {
      const history = control.history.get(id)
      const values = {
        flags: history?.join(' → ') || 'No flags picked up',
        idle: c ? printable(c.metrics.idle) : 'Bot',
        client: c ? 'Beezers web · protocol ' + c.version : 'Server bot',
        net: c ? c.metrics.display() : 'Server bot',
      }
      return (
        name + ' · ' + values[definition.option as keyof typeof values] + (c && !pilot ? ' · watching' : '')
      )
    })
  })
  api.provide('roster', ({ definition, context: { room, peer } }) =>
    members(room).map(
      ({ name, slot, client: c }) =>
        '#' +
        slot +
        ' ' +
        name +
        ' · ' +
        (!c
          ? 'bot'
          : definition.option === 'accounts'
            ? '+' + c.account
            : (c.watch ? 'observer' : 'driver') + (peer.operator ? ' · ' + c.address : '')),
    ),
  )
  api.provide('groups', ({ args, definition, context: { room, peer, control } }) => {
    const key = args.join(' ').toLowerCase()
    const role = (rank: Rank) =>
      control
        .describe()
        .filter((d) => allowed(rank, d.level))
        .map((d) => '/' + d.name)
        .join(' ')
    const all = Object.keys(control.policy.groups)
    if (definition.option === 'list') return 'Groups · ' + all.join(', ')
    if (definition.option === 'perms') {
      requireValue(!key || all.includes(key), 'Unknown group.')
      return (key ? [key] : all).map((g) => g + ' · ' + role(control.policy.groups[g]))
    }
    const c = key ? member(room, key).client : peer
    requireValue(c, 'Bots cannot have administrative access.')
    return (
      c.name +
      ' · ' +
      (definition.option === 'effective' ? role(control.rank(c)) : [...memberships(control, c)].join(', '))
    )
  })
  api.provide('membership', ({ args, definition, context: { room, peer, control } }) => {
    const name = args.at(-1)?.toLowerCase()
    requireValue(
      name && args.length >= 2 && name !== 'everyone' && Object.hasOwn(control.policy.groups, name),
      syntax(definition),
    )
    const target = member(room, args.slice(0, -1).join(' '))
    const c = target.client
    requireValue(c, 'Select a connected player.')
    if (c !== peer && c.creator) throw new CommandError('The room creator keeps owner access.')
    requireValue(!c.operator || peer.operator, 'That player has protected access.')
    const entry = control.grants.get(c.account) ?? new Set<string>()
    if (definition.option === 'add') entry.add(name)
    else requireValue(entry.delete(name), 'That group was not granted in this room.')
    control.grants.set(c.account, entry)
    for (const other of room.clients) if (other.account === c.account) control.refreshMenu(other)
    return c.name + ' · ' + [...memberships(control, c)].join(', ')
  })
  api.provide('report', ({ context: { control, peer }, definition, raw }) => {
    if (definition.option === 'file') {
      requireValue(raw, syntax(definition))
      const line = new Date().toISOString().slice(11, 19) + ' UTC · ' + peer.name + ' · ' + raw
      control.reports.push(line)
      if (control.reports.length > 100) control.reports.shift()
      control.broadcast(['New report · ' + line], 'admin')
      return 'Report received.'
    }
    const matches = control.reports.filter((line) => wildcard(line, '*' + raw + '*'))
    return matches.length ? matches : 'No matching reports.'
  })
}
