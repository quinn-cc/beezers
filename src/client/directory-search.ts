import { tr } from './i18n.js'
import { communityOrigin, publicArena, publicListingIP } from '../shared/lan.js'
import type { ModRef } from '../shared/mods.js'
import { allowsRogues } from '../shared/teams.js'
import { modeInfo, type RoomInfo } from '../shared/types.js'

// Search only descriptive fields. Never stringify a whole room, inspect the
// machine's network interfaces or use the current connection as an alias.
const normalize = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
export function searchIndex<T>(items: T[], fields: (item: T) => string) {
  return items.map((item) => ({ item, text: normalize(fields(item)) }))
}
export function matches<T>(index: { item: T; text: string }[], query: string) {
  const tokens = normalize(query).trim().split(/\s+/)
  return index.filter(({ text }) => tokens.every((term) => text.includes(term))).map(({ item }) => item)
}

export function modFields(m: ModRef) {
  return [
    m.id,
    m.name,
    m.author,
    m.description,
    'v' + m.version,
    'API ' + m.api,
    m.sha256,
    m.scripted && 'scripted',
    m.sounds && 'audio sounds',
    ...(m.settings ?? []).flatMap((s) => [s.id, s.label, 'unit' in s && s.unit]),
  ]
    .filter(Boolean)
    .join(' ')
}

export function publicLocation(room: RoomInfo, directory: boolean) {
  if (room.private) return { origin: '', ips: [] }
  const { remote } = room
  const origin = remote ? (communityOrigin(remote) ? remote : '') : directory ? publicArena : ''
  const ips = Array.isArray(room.publicIPs) ? room.publicIPs.filter(publicListingIP) : []
  return { origin, ips }
}

export function roomFields(room: RoomInfo, directory: boolean) {
  if (room.private) return ''
  const { world, rules } = room
  const { origin, ips } = publicLocation(room, directory)
  return [
    room.title,
    room.code,
    world.name,
    world.description,
    tr(world.description),
    rules.map,
    room.author,
    origin && origin + '/?room=' + room.code,
    ...ips,
    modeInfo[rules.mode].name,
    tr(modeInfo[rules.mode].name),
    rules.mode,
    rules.mode === 'capture' && 'CTF',
    rules.mode === 'solo' && 'FFA',
    rules.capacity,
    world.gravity,
    allowsRogues(rules) && 'rogue',
    ...world.teams.map((t) => t.name),
    ...rules.teams,
    ...room.mods.map(modFields),
  ]
    .filter(Boolean)
    .join(' ')
}
