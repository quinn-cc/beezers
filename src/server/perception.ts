import { readTrail, type Trail } from './flight-path.js'
import { clamp, dist } from '../shared/geometry.js'
import {
  alive,
  hasTeam,
  paletteFor,
  HZ,
  HEIGHT,
  TANK_RADIUS,
  type Pilot,
  type Position,
  type XZ,
} from '../shared/types.js'
import {
  aimPoint,
  identifiesCarrier,
  identifiesFlags,
  radarTeam,
  sceneTeam,
  silhouettes,
  visible,
} from '../shared/vision.js'
import { inSight, onRadar, shotTint } from '../shared/shots.js'
import { extents } from '../shared/motion.js'
import { Instruments, quant } from './sensors.js'
import type { State } from './state.js'

export interface Contact extends Position {
  // A local track, never a server ID. A gap in visibility loses the track.
  id: string
  team: string
  teamFlag: string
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
  // A visible flag label or an Identify/Lock result matched to a visible callsign.
  identified?: string
  // A visible chassis supplies facing. Radar returns don't.
  facing?: number
  // Only the animated hull gives away an active Phantom Zone.
  zoned?: true
  beam?: boolean
}
interface Track {
  trail: Trail
  seen: boolean
}
export interface Objective extends XZ {
  y?: number
  team: string
  taken: boolean
  dropped: boolean
  charged: boolean
}
export interface PickupMark extends XZ {
  identified?: string
}
export interface Observation {
  tick: number
  seconds: number
  teammates: number
  contacts: Contact[]
  incoming: Track[]
  flags: PickupMark[]
  teamFlags: Objective[]
  door?: XZ
}
const expert = { cadence: 4, delay: 8, range: 212, aim: 0.97, sway: 0.004, patience: 0.46, dodge: 0.93 }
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
    // Alpha-beta tracking on the painted dots. At long range a single
    // pixel of radar jitter can masquerade as an entire tank's speed.
    const dx = c.x - (p.x + p.vx * dt),
      dz = c.z - (p.z + p.vz * dt)
    const acquiring = c.samples < 3
    const alpha = c.seen ? 1 : acquiring ? 0.83 : 0.51
    const beta = c.seen ? (acquiring ? 0.93 : 0.66) : acquiring ? 0.37 : 0.138
    c.x -= (1 - alpha) * dx
    c.z -= (1 - alpha) * dz
    c.vx = p.vx + (beta * dx) / dt
    c.vz = p.vz + (beta * dz) / dt
    if (c.seen) c.vy = clamp((c.y - p.y) / dt, -36, 36)
  }
}

function byTrail(a: Track, b: Track) {
  const p = a.trail,
    q = b.trail
  return (
    byPosition(p, q) ||
    p.y - q.y ||
    p.yaw - q.yaw ||
    p.pitch - q.pitch ||
    p.speed - q.speed ||
    p.distance - q.distance ||
    p.reflections - q.reflections ||
    p.radius - q.radius ||
    p.gateWait - q.gateWait ||
    p.unarmed - q.unarmed ||
    Number(p.through) - Number(q.through) ||
    Number(p.canReflect) - Number(q.canReflect) ||
    Number(p.guided) - Number(q.guided) ||
    Number(a.seen) - Number(b.seen)
  )
}

// This adapter is the only place where the bots see a live world frame.
// Rendering predicates may read simulation state. Decisions cannot.
export function observe(
  s: State,
  me: Pilot,
  previous?: Observation,
  readout?: Readout,
  beams?: Iterable<Position>,
): Observation {
  const { catalog, frame, rules } = s
  const skill = ability[rules.difficulty]
  const display = new Instruments(s, me, skill.range)
  const tick = frame.tick
  const dt = previous ? (tick - previous.tick) / HZ : 0
  const contacts: Contact[] = [],
    incoming: Track[] = [],
    flags: PickupMark[] = [],
    teamFlags: Objective[] = []
  const solo = !hasTeam(me.team, rules.mode)
  const flashes = beams ? Array.from(beams).filter((p) => display.inView(p)) : []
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
    const teamFlag = seen ? p.teamFlag : ''
    const carrying = seen && !!p.flag
    let identified = carrying && identifiesCarrier(me, p, s) ? p.flag : undefined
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
    const facing = seen ? quant(p.yaw, 0.05) : 0
    const beam =
      carrying &&
      flashes.some(
        (q) =>
          Math.abs(q.y - p.y) < 3 &&
          dist(q, {
            x: point.x + Math.sin(facing) * TANK_RADIUS,
            z: point.z - Math.cos(facing) * TANK_RADIUS,
          }) < 2.2,
      )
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
      marked: !!teamFlag,
      teamFlag,
      shielded: seen && p.protected > 0,
      carrying,
      locked: !!blip && me.lock === p.id,
      elevation: blip && Math.abs(p.y - me.y) > 1.3 ? Math.sign(p.y - me.y) : 0,
      height,
      ...(seen ? { facing } : {}),
      ...(seen && p.zoned ? { zoned: true } : {}),
      ...(beam ? { beam: true } : {}),
      ...(identified === undefined ? {} : { identified }),
    })
  }
  associate(contacts, previous, dt, tick)

  const colors = paletteFor(catalog, me.team)
  for (const q of frame.shots) {
    // Apply the cockpit and radar visibility tests before reading any
    // flight geometry. A radar trail now supplies an exact 3D path too.
    const tracked = onRadar(catalog, q.flag, q.owner, me.id, display.reveal) && display.blip(q)
    const seen = inSight(catalog, q, me.id, display.reveal) && display.inView(q)
    if (!seen && !tracked) continue
    if (q.kind !== 'bolt') continue
    const mod = catalog.flags[q.flag]?.shot ?? {}
    if (!mod.crossZone && !!q.zoned !== me.zoned) continue
    if (!rules.friendlyFire && !solo && q.owner !== me.id) {
      const color = shotTint(catalog, q.team, q.flag)
      if (color === colors.hud || color === colors.body) continue
    }
    // Keep one's own trail. It can come back after a bank or a gate.
    // A distant shot can reach us before a nearby one via a shortcut.
    incoming.push({ seen, trail: readTrail(q, mod) })
  }
  incoming.sort(byTrail)

  for (const site of frame.pickups) {
    if (site.cooldown > 0) continue
    const seen =
      !site.flight && dist(site, me) > 2 && display.inView({ x: site.x, z: site.z, y: site.y + 1.2 })
    const point = seen ? display.scene(site) : display.blip(site)
    if (point && dist(point, me) <= 46) {
      const mark: PickupMark = { x: point.x, z: point.z }
      if (seen && identifiesFlags(me, s)) mark.identified = site.flag
      flags.push(mark)
    }
  }
  flags.sort(byPosition)
  for (const b of frame.teamFlags) {
    const mine = !!me.teamFlag && me.teamFlag === b.team
    const carrier = contacts.find((c) => c.teamFlag === b.team)
    const loose = !b.owner && !b.flight && display.inView({ x: b.x, y: b.y + 1.2, z: b.z })
    const loc = mine ? display.scene(me) : (carrier ?? (loose ? display.scene(b) : display.blip(b, true)))
    if (!loc) continue
    const status = rules.mode === 'capture'
    const taken = mine || !!carrier || (status && !!b.owner)
    const dropped = status && b.reset > 0
    const base = s.map.basePlatforms?.[rules.teams.indexOf(b.team)]
    const y = 'y' in loc ? Number(loc.y) : status && !taken && !dropped && base ? base.floor : undefined
    teamFlags.push({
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
  // Never join a marker to a pilot by the hidden team flag owner field.
  for (const b of teamFlags) {
    if (me.teamFlag === b.team || contacts.some((c) => c.teamFlag === b.team)) continue
    const near = contacts.filter((c) => !c.seen && dist(b, c) < Math.max(0.4, display.range / 116))
    if (near.length !== 1) continue
    const last = previous?.teamFlags.find((old) => old.team === b.team)
    if (!b.taken && !(b.team === '*' && last && dist(b, last) > 0.6)) continue
    near[0].teamFlag = b.team
    near[0].marked = true
    b.taken = true
  }
  return {
    tick,
    seconds: Math.ceil(frame.remaining),
    contacts,
    incoming,
    flags,
    teamFlags,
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
  sample(s: State, p: Pilot, beams?: Iterable<Position>) {
    const now = s.frame.tick
    const cutoff = now - ability[s.rules.difficulty].delay
    const previous = this.observations.at(-1)
    this.observations.push(observe(s, p, previous, this.readout, beams))
    let latest: Observation | undefined
    while (this.observations.length && this.observations[0].tick <= cutoff) latest = this.observations.shift()
    return latest
  }
}
