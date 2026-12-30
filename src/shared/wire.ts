import type { Combatant, Pilot, PowerState, Frame, Pickup, Shot, ServerPacket } from './types.js'
import { inflateSync } from 'fflate'

// A field order error is a protocol change. Enforce that every required key
// participates at compile time, and test the encoding against real matches.
function columns<T>() {
  return <K extends readonly (keyof T)[]>(
    keys: K & (Exclude<keyof T, K[number]> extends never ? unknown : never),
  ) => keys
}
const pilots = columns<Omit<Pilot, 'pair'>>()([
  'id',
  'name',
  'team',
  'model',
  'bot',
  'x',
  'y',
  'z',
  'vx',
  'vy',
  'vz',
  'yaw',
  'spin',
  'pitch',
  'bank',
  'grounded',
  'jumps',
  'gateCd',
  'padCd',
  'boost',
  'dashCd',
  'zoned',
  'buried',
  'phaseX',
  'phaseY',
  'phaseZ',
  'slow',
  'surge',
  'jam',
  'marked',
  'hidden',
  'hp',
  'respawn',
  'protected',
  'cooldown',
  'reload',
  'slots',
  'lock',
  'queued',
  'flag',
  'duration',
  'charges',
  'shield',
  'repair',
  'teamFlag',
  'handoff',
  'ramCd',
  'fired',
  'kills',
  'losses',
  'versus',
  'teamKills',
  'points',
  'assists',
  'seq',
  'age',
  'door',
  'passingFloor',
  'badge',
  'headlights',
  'placement',
  'desiredDrive',
  'agilityTicks',
  'scoreAdjustment',
] as const)
const powers = columns<PowerState>()(['flag', 'duration', 'charges', 'shield', 'repair'] as const)
const shots = columns<Shot>()([
  'id',
  'owner',
  'team',
  'flag',
  'kind',
  'x',
  'y',
  'z',
  'yaw',
  'pitch',
  'life',
  'maxLife',
  'radius',
  'speed',
  'bounces',
  'zoned',
  'gateCd',
  'request',
  'pellet',
] as const)
const pickups = columns<Omit<Pickup, 'flag'>>()([
  'id',
  'cooldown',
  'x',
  'y',
  'z',
  'expires',
  'flight',
] as const)
const identifiedPickups = columns<Pickup>()([...pickups, 'flag'] as const)

function rows<T>(items: T[], keys: readonly (keyof T)[]) {
  return items.map((item) =>
    keys.map((k) => {
      const v = item[k]
      if (typeof v !== 'number') return v
      // Rounding a heading by half a milliradian is visible at high zoom.
      const precision = k === 'yaw' || k === 'pitch' || k === 'bank' || k === 'spin' ? 100000 : 1000
      return Math.round(v * precision) / precision
    }),
  )
}
function unpack<T>(data: unknown[][], keys: readonly (keyof T)[]) {
  return data.map((row) => {
    const result = {} as T
    keys.forEach((k, i) => {
      if (row[i] != null) result[k] = row[i] as T[keyof T]
    })
    return result
  })
}
export function encode(frame: Frame, identify = false) {
  // Keep single-flag packets byte-compatible. Only carriers with two powers
  // append a pair of short rows, rounded just like their single-slot meters.
  const drivers: unknown[][] = rows(frame.pilots, pilots)
  for (let i = 0; i < drivers.length; i++) {
    const pair = frame.pilots[i].pair
    if (pair) drivers[i].push(rows(pair, powers))
  }
  const sites = rows(frame.pickups, pickups)
  if (identify) {
    // Append only materialized effects. A replacement waiting for its
    // portal must not reveal the next power early.
    for (let i = 0; i < sites.length; i++) {
      const item = frame.pickups[i]
      if (item.flag && (!item.cooldown || (item.flight && frame.tick >= item.flight.start)))
        sites[i].push(item.flag)
    }
  }
  return JSON.stringify({
    op: 'frame',
    frame: {
      ...frame,
      remaining: Math.round(frame.remaining * 1000) / 1000,
      pilots: drivers,
      shots: rows(frame.shots, shots),
      pickups: sites,
    },
  })
}
// The public 2.5.0 host also speaks protocol 15. Its welcome packet and
// event sources use named fields. Packed pilots kept the same column order.
function readCarrier(person: Combatant & { banner?: string }) {
  person.teamFlag ??= person.banner ?? ''
  delete person.banner
}

const utf8 = new TextDecoder()
export function decode(data: string | ArrayBuffer | Uint8Array): ServerPacket {
  const packet = JSON.parse(
    typeof data === 'string'
      ? data
      : utf8.decode(inflateSync(data instanceof Uint8Array ? data : new Uint8Array(data))),
  )
  if (packet.op !== 'welcome' && packet.op !== 'frame') return packet
  const f = packet.frame
  if (!Array.isArray(f?.teamFlags)) {
    if (!Array.isArray(f?.banners))
      return { op: 'depart', reason: 'The server sent an incompatible match snapshot without team flags.' }
    f.teamFlags = f.banners
    delete f.banners
    if (packet.op === 'welcome') for (const pilot of f.pilots) readCarrier(pilot)
    for (const event of f.events) if (event.source) readCarrier(event.source)
  }
  if (packet.op === 'welcome') return packet
  const drivers = unpack<Pilot>(f.pilots, pilots)
  for (let i = 0; i < drivers.length; i++) {
    const pair = f.pilots[i][pilots.length]
    if (Array.isArray(pair) && pair.length === 2) {
      const [first, second] = unpack<PowerState>(pair, powers)
      drivers[i].pair = [first, second]
    }
  }
  f.pilots = drivers
  f.shots = unpack<Shot>(f.shots, shots)
  f.pickups = unpack<Pickup>(f.pickups, identifiedPickups)
  return packet
}
