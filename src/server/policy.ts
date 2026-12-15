import { clamp, angleTo, wrap } from '../shared/geometry.js'
import { areaRadius } from '../shared/shots.js'
import type { Arena } from '../shared/types.js'
import type { Contact } from './perception.js'
import type { Driver } from './sensors.js'
import { recognized, type Aim, type Danger } from './tactics.js'

export interface Choice {
  drive: number
  turn: number
  fire: boolean
  jump: boolean
}
export interface Policy {
  // Optional offline demonstration collector. The action function gets
  // only a numeric vector. No game, label, ID, map name or outcome.
  observe?: (input: Float32Array, label: Choice) => void
  act?: (input: Float32Array) => Choice
}

export const channels = [
  'distance',
  'nearDistance',
  'bearing',
  'sideVelocity',
  'radialVelocity',
  'rise',
  'relativeHeight',
  'trackAge',
  'camera',
  'altitude',
  'ownSpeed',
  'ownVertical',
  'ownAir',
  'ready',
  'canJump',
  'shield',
  'turnRate',
  'ownRam',
  'ownArea',
  'ownBeam',
  'ownGuidance',
  'ownSteal',
  'ownRange',
  'ownPhase',
  'objectCarrier',
  'identified',
  'ram',
  'waveRadius',
  'targetShield',
  'guided',
  'piercing',
  'compressed',
  'leadAngle',
  'lateralOffset',
  'verticalOffset',
  'travel',
  'apparentWidth',
  'tracking',
  'areaDistance',
  'latency',
  'incoming',
  'arrival',
  'miss',
  'relativeY',
  'incomingSin',
  'incomingCos',
  'inCockpit',
  'protection',
  'seen',
  'bearingRate',
  'driverLength',
  'driverWidth',
  'driverCompression',
  'waypointDistance',
  'radarElevation',
  'apparentMotion',
] as const
const scale = (v: number, unit: number) => clamp(v / unit, -1, 1)
export function features(
  p: Driver,
  c: Contact,
  a: Aim,
  d: Danger | undefined,
  ready: boolean,
  leap: boolean,
  age: number,
  arena: Arena,
  waypointDistance: number,
) {
  const own = arena.catalog.flags[p.flag],
    target = recognized(c, arena)
  const s = Math.sin(p.yaw),
    z = Math.cos(p.yaw)
  const h = arena.catalog.physics
  return Float32Array.of(
    scale(a.range, 180),
    scale(a.range, 42),
    scale(wrap(angleTo(p, c) - p.yaw), 0.55),
    scale(c.vx * z + c.vz * s, 38),
    scale(c.vx * s - c.vz * z, 38),
    scale(c.vy, 24),
    scale(c.y - p.y, 18),
    scale(c.samples, 6),
    scale(p.pitch, 0.5),
    scale(p.y, 25),
    scale(p.vx * s - p.vz * z, 38),
    scale(p.vy, 24),
    +!p.grounded,
    +ready,
    +leap,
    +!!p.shield,
    scale((own?.motion.turn ?? 1) * (p.buried ? 0.55 : 1) - 1, 1),
    +!!own?.chassis.ram,
    +a.area,
    +(own?.shot.kind === 'beam'),
    +!!own?.shot.seek,
    +(own?.shot.effect === 'steal'),
    scale(h.shotRange * (own?.shot.range ?? 1), h.shotRange),
    +p.zoned,
    +c.marked,
    +!!target,
    +!!target?.chassis.ram,
    target?.shot.kind === 'wave' ? scale(areaRadius(target.shot), 90) : 0,
    +!!target?.chassis.shield,
    +!!target?.shot.seek,
    +!!target?.shot.pierce,
    scale(c.height - 2, 1.2),
    scale(a.error, 0.22),
    scale(Math.sin(a.error) * a.range, 5),
    scale(a.vertical, foeScale(c)),
    scale(a.t, 1.6),
    scale(a.width, 2),
    +a.tracking,
    a.area ? scale(a.separation / a.arcRadius, 2) : 0,
    scale(age, 0.4),
    +!!d,
    d?.eta ?? 0,
    d ? scale(d.lateral, 6) : 0,
    d ? scale(d.elevation, 4) : 0,
    d ? Math.sin(d.bearing) : 0,
    d ? Math.cos(d.bearing) : 0,
    +!!d?.visible,
    +!!p.protected,
    +c.seen,
    scale(a.rate, 1.2),
    scale(own?.motion.size ?? 1, 1.5),
    scale(own?.motion.width ?? 1, 1),
    scale(p.buried, 1.3),
    scale(waypointDistance, 15),
    c.elevation,
    scale(Math.hypot(c.vx, c.vz), 40),
  )
}
function foeScale(c: Contact) {
  return Math.max(0.6, c.height * 1.5)
}
