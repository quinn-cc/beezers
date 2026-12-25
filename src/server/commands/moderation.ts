import { BlockList, isIP } from 'node:net'
import { requireValue, syntax, wildcard } from '../../shared/commands.js'
import type { Client } from '../rooms.js'
import { member, authorizeTarget } from './users.js'
import type { ServerAPI } from './pack.js'
import { alive } from '../../shared/types.js'

type Kind = 'host' | 'id' | 'ip'
type Ban = {
  kind: Kind
  key: string
  expires: number
  reason: string
  match: (c: Client) => boolean
  master?: boolean
}
function duration(token: string) {
  if (/^(forever|permanent|max|0)$/i.test(token)) return Infinity
  if (/^(short|default)$/i.test(token)) token = '5h'
  const units: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400, w: 604800, y: 31536000 }
  let seconds = 0
  requireValue(
    /^(?:[0-9]+[smhdwy])+$/i.test(token) || /^\d+$/.test(token),
    'Use a duration such as 30m, 2h, 1w, 1y, short or forever.',
  )
  for (const t of token.toLowerCase().matchAll(/([0-9]+)([smhdwy]?)/g))
    seconds += Number(t[1]) * units[t[2] || 'm']
  requireValue(
    seconds > 0 && seconds <= 315360000,
    'Duration must be between 1 second and 10 years or forever.',
  )
  return Date.now() + seconds * 1000
}
function ipFilter(pattern: string) {
  const [base, width, extra] = pattern.split('/')
  const family = isIP(base)
  if (family) {
    const type = family === 4 ? 'ipv4' : 'ipv6'
    const list = new BlockList()
    if (width === undefined) list.addAddress(base, type)
    else {
      requireValue(
        extra === undefined && /^\d+$/.test(width) && Number(width) <= (family === 4 ? 32 : 128),
        'Invalid CIDR prefix.',
      )
      list.addSubnet(base, Number(width), type)
    }
    return (ip: string) => isIP(ip) === family && list.check(ip, type)
  }
  requireValue(
    pattern.split('.').length === 4 &&
      pattern.split('.').every((n) => n === '*' || (/^\d{1,3}$/.test(n) && Number(n) <= 255)),
    'Use an IP address, a wildcard or a subnet.',
  )
  return (ip: string) => wildcard(ip, pattern)
}
const clean = (s: string) => s.replace(/^\+/, '').toLowerCase()
export class BanBook {
  private local: Ban[] = []
  private master: Ban[] = []
  constructor(master: string[]) {
    this.reload(master)
  }
  reload(addresses: string[]) {
    this.master = addresses.map((key) => {
      const check = ipFilter(key)
      return {
        kind: 'ip',
        key,
        master: true,
        reason: 'Host policy',
        expires: Infinity,
        match: (c) => check(c.address),
      }
    })
  }
  private prune() {
    this.local = this.local.filter((row) => row.expires > Date.now())
  }
  reason(c: Client) {
    this.prune()
    const found = this.master.find((r) => r.match(c)) ?? this.local.find((r) => r.match(c))
    return found ? 'Banned · ' + found.reason : ''
  }
  add(kind: Kind, token: string, expires: number, reason: string) {
    const key = clean(token)
    this.prune()
    requireValue(this.local.length < 500, 'The room ban list is full.')
    requireValue(key && key.length <= 128, 'Invalid ban key.')
    if (kind === 'host') requireValue(/^[\w?*.-]+$/.test(key), 'Invalid hostname.')
    const check = kind === 'ip' ? ipFilter(key) : undefined
    const match = (c: Client) =>
      kind === 'ip'
        ? check!(c.address)
        : kind === 'id'
          ? clean(c.account) === key
          : !!c.hostname && wildcard(c.hostname, key)
    this.remove(kind, key)
    this.local.push({ kind, key, reason, expires, match })
    return match
  }
  remove(kind: Kind, key: string) {
    const size = this.local.length
    this.local = this.local.filter((b) => b.kind !== kind || b.key !== clean(key))
    return this.local.length < size
  }
  list(kind: Kind | 'master', filter = '') {
    this.prune()
    const bans = kind === 'master' ? this.master : this.local.filter((r) => r.kind === kind)
    const rows = bans
      .filter((r) => wildcard(r.key + ' ' + r.reason, '*' + clean(filter) + '*'))
      .map(
        (r) =>
          (r.kind === 'id' ? '+' : '') +
          r.key +
          ' · ' +
          (Number.isFinite(r.expires) ? Math.ceil((r.expires - Date.now()) / 60000) + ' min' : 'permanent') +
          ' · ' +
          r.reason,
      )
    return rows.length ? rows : 'No matching bans.'
  }
  check(ip: string) {
    requireValue(isIP(ip), 'Use a valid IP address.')
    const ban = [...this.master, ...this.local].find(
      (b) => b.kind === 'ip' && b.expires > Date.now() && ipFilter(b.key)(ip),
    )
    return ip + (ban ? ' matches ' + ban.key + ' · ' + ban.reason : ' is allowed.')
  }
}

export function moderation(api: ServerAPI) {
  api.provide('discipline', ({ args, context: { peer, room, control }, definition }) => {
    requireValue(args[0], syntax(definition))
    const target = member(room, args[0])
    authorizeTarget(control, peer, target)
    const { pilot, client: c, name } = target
    const op = definition.option
    const reason = args.slice(1).join(' ')
    if (op === 'kill') {
      requireValue(pilot && alive(pilot), 'That player has no living tank.')
      room.match.combat.eliminate(pilot)
      control.broadcast([name + ' eliminated by ' + peer.name + (reason ? ' · ' + reason : '')])
      return
    }
    requireValue(c, 'Select a connected player.')
    if (op === 'kick') {
      c.depart('Kicked by ' + peer.name + (reason ? ' · ' + reason : ''))
      return name + ' disconnected.'
    }
    if (op === 'mute') control.muted.add(c.account)
    else control.muted.delete(c.account)
    const result = name + (op === 'mute' ? ' muted.' : ' unmuted.')
    c.notice([result])
    if (c !== peer) return result
  })
  api.provide('muted', ({ context: { room, control } }) => {
    const rows = [...room.clients].filter((c) => control.muted.has(c.account)).map((c) => c.name)
    return 'Muted · ' + (rows.join(', ') || 'nobody')
  })
  api.provide('ban', ({ context: { room, control, peer }, args, definition }) => {
    const [who, time, ...message] = args
    requireValue(who && time && message.length, syntax(definition))
    const reason = message.join(' '),
      expires = duration(time)
    let kind = definition.option as Kind,
      token = who
    if (
      (kind === 'ip' && !isIP(who.split('/')[0]) && !who.includes('*')) ||
      (kind === 'id' && !who.startsWith('+'))
    ) {
      const target = member(room, who)
      requireValue(target.client && target.client !== peer, 'Choose another connected player.')
      authorizeTarget(control, peer, target)
      // A private room owner cannot query or infer co-players' host IPs.
      if (!peer.operator || target.client.address === peer.address) kind = 'id'
      token = kind === 'ip' ? target.client.address : target.client.account
    }
    const match = control.bans.add(kind, token, expires, reason)
    for (const c of room.clients)
      if (c !== peer && control.rank(c) === 'player' && match(c)) c.depart('Banned · ' + reason)
    return 'Added ' + kind + ' ban · ' + token
  })
  api.provide('bans', ({ context: { control }, definition, args }) =>
    control.bans.list(definition.option as Kind, args.join(' ')),
  )
  api.provide('unban', ({ context: { control }, definition, args }) => {
    requireValue(args.length === 1, syntax(definition))
    requireValue(control.bans.remove(definition.option as Kind, args[0]), 'No matching room ban.')
    return 'Removed ban · ' + args[0]
  })
  api.provide('check', ({ context: { control }, args }) => control.bans.check(args[0] ?? ''))
  api.provide('master', ({ context: { control }, args, definition }) => {
    const sub = args[0]?.toLowerCase()
    if (sub === 'list') return control.bans.list('master')
    requireValue(sub === 'flush' || sub === 'reload', syntax(definition))
    control.bans.reload(sub === 'flush' ? [] : control.pack.policy().master)
    return sub === 'flush' ? 'Cleared the master list in this room.' : 'Master list reloaded.'
  })
}
