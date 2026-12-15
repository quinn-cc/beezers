import type { Pilot, Frame, Pickup, Shot, ServerPacket } from './types.js'
import { inflateSync } from 'fflate'

// A field order error is a protocol change. Enforce that every required key
// participates at compile time, and test the encoding against real matches.
function columns<T>() {
  return <K extends readonly (keyof T)[]>(
    keys: K & (Exclude<keyof T, K[number]> extends never ? unknown : never),
  ) => keys
}
const pilots = columns<Pilot>()([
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
  'banner',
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
] as const)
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
const pickups = columns<Pickup>()(['id', 'cooldown', 'x', 'y', 'z', 'expires', 'flight'] as const)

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
      if (row[i] !== null) result[k] = row[i] as T[keyof T]
    })
    return result
  })
}
export function encode(frame: Frame) {
  return JSON.stringify({
    op: 'frame',
    frame: {
      ...frame,
      remaining: Math.round(frame.remaining * 1000) / 1000,
      pilots: rows(frame.pilots, pilots),
      shots: rows(frame.shots, shots),
      pickups: rows(frame.pickups, pickups),
    },
  })
}
const utf8 = new TextDecoder()
export function decode(data: string | ArrayBuffer | Uint8Array): ServerPacket {
  const packet = JSON.parse(
    typeof data === 'string'
      ? data
      : utf8.decode(inflateSync(data instanceof Uint8Array ? data : new Uint8Array(data))),
  )
  if (packet.op === 'frame') {
    const f = packet.frame
    f.pilots = unpack<Pilot>(f.pilots, pilots)
    f.shots = unpack<Shot>(f.shots, shots)
    f.pickups = unpack<Pickup>(f.pickups, pickups)
  }
  return packet
}
