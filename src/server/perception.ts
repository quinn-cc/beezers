import { clamp, dist, wrap } from '../shared/geometry.js'
import {
  alive,
  individual,
  paletteFor,
  HZ,
  HEIGHT,
  type Pilot,
  type Position,
  type XZ,
} from '../shared/types.js'
import { aimPoint, radarTeam, sceneTeam, silhouettes, visible } from '../shared/vision.js'
import { onRadar, shotTint } from '../shared/shots.js'
import { extents } from '../shared/motion.js'
import { Instruments, quant } from './sensors.js'
import type { State } from './state.js'

export interface Contact extends Position {
  // A local track, never a server ID. A gap in visibility loses the track.
  id: string
  team: string
  banner: string
  friend: boolean
  seen: boolean
  shielded: boolean
  carrying: boolean
  height: number
  vx: number
  vz: number
  vy: number
  samples: number
  marked: boolean
  locked: boolean
  elevation: number
  // Only an Identify or Lock result matched to a visible callsign can set this.
  identified?: string
}
interface Track extends Position {
  yaw: number
  pitch: number
  speed: number
  through: boolean
  radius: number
  seen: boolean
}
export interface Objective extends XZ {
  y?: number
  team: string
  taken: boolean
  dropped: boolean
  charged: boolean
}
export interface Observation {
  tick: number
  seconds: number
  teammates: number
  contacts: Contact[]
  incoming: Track[]
  flags: XZ[]
  banners: Objective[]
  door?: XZ
}
const expert = { cadence: 4, delay: 8, range: 212, aim: 0.97, sway: 0.009, patience: 0.13, dodge: 0.84 }
export const ability = {
  rookie: { cadence: 10, delay: 19, range: 89, aim: 0.52, sway: 0.046, patience: 0.32, dodge: 0.21 },
  pilot: { cadence: 6, delay: 11, range: 152, aim: 0.84, sway: 0.018, patience: 0.19, dodge: 0.59 },
  ace: expert,
  neural: expert,
}
export type Skill = typeof ability.pilot
interface Readout {
  name: string
  team: string
  power: string
  expires: number
}
function byPosition(a: XZ, b: XZ) {
  return a.x - b.x || a.z - b.z
}
function byContact(a: Contact, b: Contact) {
  return (
    byPosition(a, b) ||
    a.y - b.y ||
    (a.team < b.team ? -1 : a.team > b.team ? 1 : 0) ||
    Number(b.seen) - Number(a.seen)
  )
}

// Associate observations by displayed colour and predicted proximity only.
// Each prior return may match at most one new one, including decoys.
function associate(contacts: Contact[], previous: Observation | undefined, dt: number, tick: number) {
  const candidates = previous && dt > 0 && dt < 0.5 ? previous.contacts.slice() : []
  contacts.sort(byContact)
  for (let i = 0; i < contacts.length; i++) {
    const c = contacts[i]
    c.id = tick + '/' + i
    let best = -1,
      score = Infinity
    for (let j = 0; j < candidates.length; j++) {
      const p = candidates[j]
      if (p.team !== c.team || p.seen !== c.seen) continue
      const dx = c.x - p.x,
        dz = c.z - p.z
      if (dx * dx + dz * dz > (58 * dt + (c.seen ? 1 : 3)) ** 2) continue
      const d = (dx - p.vx * dt) ** 2 + (dz - p.vz * dt) ** 2
      if (d < score) {
        best = j
        score = d
      }
    }
    if (best < 0) continue
    const p = candidates.splice(best, 1)[0]
    c.id = p.id
    c.samples = p.samples + 1
    const blend = c.seen ? (c.samples === 2 ? 0.93 : 0.66) : 0.36
    c.vx = p.vx + ((c.x - p.x) / dt - p.vx) * blend
    c.vz = p.vz + ((c.z - p.z) / dt - p.vz) * blend
    if (c.seen) c.vy = clamp((c.y - p.y) / dt, -36, 36)
  }
}

function trajectories(next: Track[], previous: Observation | undefined, dt: number) {
  const candidates = previous && dt > 0 && dt < 0.5 ? previous.incoming.slice() : []
  for (const q of next) {
    let index = -1,
      score = Infinity
    for (let i = 0; i < candidates.length; i++) {
      const last = candidates[i]
      if (q.seen !== last.seen || Math.abs(wrap(last.yaw - q.yaw)) > 0.44) continue
      const dx = q.x - last.x,
        dz = q.z - last.z
      const along = dx * Math.sin(q.yaw) - dz * Math.cos(q.yaw)
      const side = dx * Math.cos(q.yaw) + dz * Math.sin(q.yaw)
      if (along < 0 || along > dt * 240 + 3 || Math.abs(side) > (q.seen ? 1.8 : 4)) continue
      const err = side * side * 3 + (along - last.speed * dt) ** 2
      if (err < score) {
        score = err
        index = i
      }
    }
    if (index < 0) continue
    const a = candidates.splice(index, 1)[0]
    const run = dist(q, a)
    if (q.seen) q.pitch = quant(Math.atan2(q.y - a.y, run), 0.025)
    const measured = run / Math.max(0.12, Math.cos(q.pitch)) / dt
    q.speed = clamp(0.28 * a.speed + 0.72 * measured, 20, 250)
  }
}

// This adapter is the only place where the bots see a live world frame.
// Rendering predicates may read simulation state. Decisions cannot.
export function observe(s: State, me: Pilot, previous?: Observation, readout?: Readout): Observation {
  const { catalog, frame, rules } = s
  const skill = ability[rules.difficulty]
  const display = new Instruments(s, me, skill.range)
  const tick = frame.tick
  const dt = previous ? (tick - previous.tick) / HZ : 0
  const contacts: Contact[] = [],
    incoming: Track[] = [],
    flags: XZ[] = [],
    banners: Objective[] = []
  const solo = individual(rules.mode)
  const draw = silhouettes(frame, me, s).filter((p) => p.id !== me.id && alive(p))
  // Work front to back for occlusion, then sort the emitted observations
  // independently of roster order and unobserved distances.
  draw.sort((a, b) => (a.x - me.x) ** 2 + (a.z - me.z) ** 2 - (b.x - me.x) ** 2 - (b.z - me.z) ** 2)
  for (const p of draw) {
    const blip = visible(me, p, s, 'radar') ? display.blip(p) : undefined
    const seen = visible(me, p, s, 'scene') && display.inView(aimPoint(p, s))
    if (!seen && !blip) continue
    const paint = seen ? sceneTeam(me, p, catalog) : undefined
    const radarPaint = blip ? radarTeam(me, p, catalog) : undefined
    let team = (!paint || (paint === me.team && rules.difficulty !== 'rookie') ? radarPaint : paint) ?? paint!
    const pose = seen ? display.scene(p) : undefined
    const point = pose ?? blip!
    const banner = seen ? p.banner : ''
    const carrying = seen && !!p.flag
    let identified: string | undefined
    if (
      seen &&
      readout &&
      readout.expires > tick &&
      p.name === readout.name &&
      display.inView({ x: p.x, y: p.y + 2.75, z: p.z }) &&
      carrying === !!readout.power
    ) {
      team = readout.team
      identified = readout.power
    }
    const size = seen ? extents(catalog.flags[p.flag]?.motion) : undefined
    const height = size ? quant(size.h - p.buried, 0.2) : HEIGHT
    if (size) display.occlude(p, size.r, height)
    contacts.push({
      id: '',
      team,
      x: point.x,
      z: point.z,
      y: pose?.y ?? 0,
      friend: !solo && team === me.team,
      vx: 0,
      vy: 0,
      vz: 0,
      samples: 1,
      seen,
      marked: !!banner,
      banner,
      shielded: seen && p.protected > 0,
      carrying,
      locked: !!blip && me.lock === p.id,
      elevation: blip && Math.abs(p.y - me.y) > 1.3 ? Math.sign(p.y - me.y) : 0,
      height,
      ...(identified === undefined ? {} : { identified }),
    })
  }
  associate(contacts, previous, dt, tick)

  const colors = paletteFor(catalog, me.team)
  for (const q of frame.shots) {
    if (q.kind === 'wave') continue
    const tracked = onRadar(catalog, q.flag, q.owner, me.id, display.reveal) ? display.blip(q) : undefined
    const seen = display.inView(q)
    if (!seen && !tracked) continue
    if (!rules.friendlyFire && !solo) {
      // A pilot sees the tint, not a shooter ID. This can mistake a
      // reflection of the driver's own shot for friendly traffic.
      const color = shotTint(catalog, q.team, q.flag)
      if (color === colors.hud || color === colors.body) continue
    }
    const pose = seen ? display.scene(q) : undefined
    const point = pose ?? tracked!
    if (dist(point, me) > 120) continue
    // The short line on radar gives a bearing, but no owner, speed, pitch,
    // altitude or special ability. Even friendly-coloured shots can rebound.
    const yaw = quant(wrap(q.yaw - me.yaw), seen ? 0.025 : 0.125) + quant(me.yaw, 0.0015)
    incoming.push({
      x: point.x,
      z: point.z,
      y: pose?.y ?? quant(display.eye.y, 0.1),
      seen,
      yaw,
      pitch: 0,
      speed: catalog.physics.shotSpeed,
      radius: 0.5,
      through: seen && !!(q.zoned || catalog.flags[q.flag]?.shot.visual?.entryShimmer),
    })
  }
  incoming.sort((a, b) => dist(a, me) - dist(b, me) || byPosition(a, b) || a.yaw - b.yaw)
  if (incoming.length > 48) incoming.length = 48
  trajectories(incoming, previous, dt)

  for (const site of frame.pickups) {
    if (site.cooldown > 0) continue
    const seen =
      !site.flight && dist(site, me) > 2 && display.inView({ x: site.x, z: site.z, y: site.y + 1.2 })
    const point = seen ? display.scene(site) : display.blip(site)
    if (point && dist(point, me) <= 46) flags.push({ x: point.x, z: point.z })
  }
  flags.sort(byPosition)
  for (const b of frame.banners) {
    const mine = !!me.banner && me.banner === b.team
    const carrier = contacts.find((c) => c.banner === b.team)
    const loose = !b.owner && !b.flight && display.inView({ x: b.x, y: b.y + 1.2, z: b.z })
    const loc = mine ? display.scene(me) : (carrier ?? (loose ? display.scene(b) : display.blip(b, true)))
    if (!loc) continue
    const status = rules.mode === 'capture'
    const taken = mine || !!carrier || (status && !!b.owner)
    const dropped = status && b.reset > 0
    const base = s.map.basePlatforms?.[rules.teams.indexOf(b.team)]
    const y = 'y' in loc ? Number(loc.y) : status && !taken && !dropped && base ? base.floor : undefined
    banners.push({
      x: loc.x,
      z: loc.z,
      y,
      team: b.team,
      taken,
      dropped,
      charged: (mine || !!carrier || loose) && b.charged,
    })
  }
  // A coloured cross moving with a single return is a public cue.
  // Never join a marker to a pilot by the hidden banner owner field.
  for (const b of banners) {
    if (me.banner === b.team || contacts.some((c) => c.banner === b.team)) continue
    const near = contacts.filter((c) => !c.seen && dist(b, c) < Math.max(0.4, display.range / 116))
    if (near.length !== 1) continue
    const last = previous?.banners.find((old) => old.team === b.team)
    if (!b.taken && !(b.team === '*' && last && dist(b, last) > 0.6)) continue
    near[0].banner = b.team
    near[0].marked = true
    b.taken = true
  }
  return {
    tick,
    seconds: Math.ceil(frame.remaining),
    contacts,
    incoming,
    flags,
    banners,
    teammates: solo ? 0 : frame.pilots.filter((q) => q.team === me.team).length - 1,
    door: display.door(tick),
  }
}

export class Perception {
  private observations: Observation[] = []
  private readout?: Readout
  // Issued only after the normal Identify/Use button has produced the same
  // callsign, team and flag announcement the HUD shows for 1.7 seconds.
  report(name: string, team: string, power: string, tick: number) {
    this.readout = name ? { name, team, power, expires: tick + Math.round(1.7 * HZ) } : undefined
  }
  sample(s: State, p: Pilot) {
    const now = s.frame.tick
    const cutoff = now - ability[s.rules.difficulty].delay
    const previous = this.observations.at(-1)
    this.observations.push(observe(s, p, previous, this.readout))
    let latest: Observation | undefined
    while (this.observations.length && this.observations[0].tick <= cutoff) latest = this.observations.shift()
    return latest
  }
}
