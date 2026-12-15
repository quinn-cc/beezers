import { extents } from '../shared/motion.js'
import { clamp, cast, dist, angleTo, wrap, DEG } from '../shared/geometry.js'
import {
  alive,
  allied,
  HZ,
  HEIGHT,
  type Banner,
  type Pilot,
  type Position,
  type XZ,
} from '../shared/types.js'
import { aimPoint, radarTeam, sceneTeam, silhouettes, visible } from '../shared/vision.js'
import { onRadar } from '../shared/shots.js'
import type { State } from './state.js'

// The decision code only gets the driver's own tank, static terrain and a
// delayed sample. No enemy control state, cooldowns, destinations, future
// trajectory or unrevealed contents of pickups enter a decision.
export interface Contact extends Position {
  id: string
  team: string
  banner: string
  friend: boolean
  seen: boolean
  shielded: boolean
  zoned?: boolean
  carrying: boolean
  height: number
  vx: number
  vz: number
  vy: number
  marked: boolean
}
interface Track extends Position {
  id: number
  yaw: number
  pitch: number
  speed: number
  through: boolean
  radius: number
}
export interface Observation {
  tick: number
  contacts: Contact[]
  incoming: Track[]
  flags: XZ[]
  banners: Banner[]
}
export const ability = {
  rookie: { cadence: 10, delay: 19, range: 89, aim: 0.52, sway: 0.046, patience: 0.32, dodge: 0.21 },
  pilot: { cadence: 6, delay: 11, range: 152, aim: 0.84, sway: 0.018, patience: 0.19, dodge: 0.59 },
  ace: { cadence: 4, delay: 8, range: 212, aim: 0.97, sway: 0.009, patience: 0.13, dodge: 0.84 },
}
export type Skill = typeof ability.pilot

function inView(me: Pilot, eye: Position, target: Position, range: number, view: number) {
  return (
    Math.abs(wrap(angleTo(me, target) - me.yaw)) < view &&
    Math.abs(Math.atan2(target.y - eye.y, range) - me.pitch) < Math.atan((Math.tan(view) * 9) / 16)
  )
}
const quant = (n: number, q: number) => Math.round(n / q) * q

export function observe(s: State, me: Pilot, previous?: Observation): Observation {
  const { catalog, frame, map, rules } = s
  const sense = catalog.flags[me.flag]?.sight
  const skill = ability[rules.difficulty]
  const span = Math.max(...map.size)
  const radar =
    me.jam || sense?.radar === 'off'
      ? 0
      : sense?.radar === 'fog'
        ? 35
        : sense?.radar === 'long'
          ? span
          : span * 0.5
  const limit = sense?.haze ? 33 : skill.range
  const fov = sense?.fov ? Math.atan((Math.tan((DEG * sense.fov) / 2) * 16) / 9) : Math.PI / 4
  const eye = aimPoint(me, s)
  const contacts: Contact[] = [],
    incoming: Track[] = []
  const dt = previous ? (frame.tick - previous.tick) / HZ : 0
  const free = (v: Position) => !cast(map, eye, v, 0.04, 'solid')
  for (const p of silhouettes(frame, me, s)) {
    if (!alive(p) || p.id === me.id) continue
    const r = dist(p, me)
    const blip = r < radar && visible(me, p, s, 'radar')
    const mark = !!p.banner
    let seen = false
    if (r <= limit && visible(me, p, s, 'scene')) {
      const head = aimPoint(p, s)
      seen = inView(me, eye, head, r, fov) && free(head)
    }
    if (!seen && !blip && !mark) continue
    // Check only the channels the driver has. Experienced bots notice an
    // enemy colour on either instrument, but cannot see through both.
    const paint = seen ? sceneTeam(me, p, catalog) : undefined
    const radarPaint = blip ? radarTeam(me, p, catalog) : undefined
    const team = !paint
      ? (radarPaint ?? p.team)
      : rules.difficulty !== 'rookie' && paint === me.team
        ? (radarPaint ?? paint)
        : paint
    const friend = allied(me, { team, id: p.id }, rules.mode)
    const last = previous?.contacts.find((q) => q.id === p.id)
    const unit = seen ? 0.04 : Math.max(0.9, radar / 130)
    const x = quant(p.x, unit),
      z = quant(p.z, unit),
      y = seen ? quant(p.y, 0.06) : 0
    let vx = 0,
      vz = 0,
      vy = 0
    if (last && dt > 0 && dt < 0.5 && last.seen === seen) {
      const dx = (x - last.x) / dt,
        dz = (z - last.z) / dt
      const blend = seen ? 0.78 : 0.4
      // Do not infer impossible velocities when a tank teleports.
      if (Math.hypot(dx, dz) < 65) {
        vx = last.vx + (dx - last.vx) * blend
        vz = last.vz + (dz - last.vz) * blend
        if (seen) vy = clamp((y - last.y) / dt, -32, 32)
      }
    }
    contacts.push({
      id: p.id,
      team,
      x,
      y,
      z,
      friend,
      vx,
      vy,
      vz,
      seen,
      marked: mark,
      banner: p.banner,
      zoned: seen ? p.zoned : undefined,
      shielded: seen && p.protected > 0,
      carrying: seen && !!p.flag,
      height: seen ? extents(catalog.flags[p.flag]?.motion).h - p.buried : HEIGHT,
    })
  }
  for (const q of frame.shots) {
    if (q.kind !== 'bolt' || incoming.length >= 48) continue
    if (q.owner !== me.id && allied(me, { id: q.owner, team: q.team }, rules.mode) && !rules.friendlyFire)
      continue
    const r = dist(me, q)
    if (r > 120) continue
    const tracked = r < radar && onRadar(catalog, q.flag, q.owner, me.id, sense?.reveal)
    const seen = r < limit && inView(me, eye, q, r, fov) && free(q)
    if (!tracked && !seen) continue
    const last = previous?.incoming.find((i) => i.id === q.id)
    // A blip shows a bearing, but not an exact altitude or travel speed.
    const estimated = last && dt > 0 ? dist(last, q) / dt : catalog.physics.shotSpeed
    incoming.push({
      id: q.id,
      x: quant(q.x, seen ? 0.07 : 0.7),
      z: quant(q.z, seen ? 0.07 : 0.7),
      y: seen ? quant(q.y, 0.1) : eye.y,
      yaw: quant(q.yaw, seen ? 0.009 : 0.022),
      pitch: seen ? q.pitch : 0,
      speed: clamp(estimated, 20, 250),
      radius: seen ? q.radius : 0.2,
      through: seen && !!catalog.flags[q.flag]?.shot.through,
    })
  }
  const flags: XZ[] = []
  for (const site of frame.pickups) {
    if (site.cooldown > 0 || dist(site, me) > 46) continue
    if (
      radar > dist(site, me) ||
      (inView(me, eye, site, dist(site, me), fov) && free({ x: site.x, z: site.z, y: site.y + 1 }))
    )
      flags.push({ x: site.x, z: site.z })
  }
  // Objective markers are public to all clients. Copy their coordinates so
  // they cannot continue tracking a carrier between decisions.
  return { tick: frame.tick, contacts, incoming, flags, banners: frame.banners.map((b) => ({ ...b })) }
}

export class Perception {
  private observations: Observation[] = []
  sample(s: State, p: Pilot) {
    const now = s.frame.tick
    const cutoff = now - ability[s.rules.difficulty].delay
    const previous = this.observations.at(-1)
    this.observations.push(observe(s, p, previous))
    let latest: Observation | undefined
    while (this.observations.length && this.observations[0].tick <= cutoff) latest = this.observations.shift()
    return latest
  }
}
