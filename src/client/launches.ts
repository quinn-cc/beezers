import type { ShotMod } from '../shared/content.js'
import { LocalDoor } from './local-door.js'
import { lerpPos } from '../shared/geometry.js'
import { aimPoint, visible } from '../shared/vision.js'
import {
  volley,
  pelletOffset,
  projectile,
  readySlot,
  shotFlag,
  spendSlot,
  turnFlight,
} from '../shared/launch.js'
import { areaRadius, inheritLaunch, waveRadius } from '../shared/shots.js'
import { flightLeg, redirect, surfaceEpsilon, SurfaceProgress } from '../shared/surfaces.js'
import {
  DT,
  position,
  type Arena,
  type Frame,
  type GameEvent,
  type Pilot,
  type Position,
  type Shot,
  type ViewPose,
} from '../shared/types.js'

// A pending flight only touches the level. Damage, scores, and contacts with
// players stay entirely on the server. Keep the same visual ID through handoff
// so particle trails, flares, and expanding shells do not restart.
type Preview = {
  born: number
  tick: number
  flag: string
  fired: string[]
  slot: number
  reload: number
  ids: number[]
  starts: Shot[]
  direct: { q: Shot; speed: number; yaw: number; pitch: number }[]
  confirmed: boolean
}

type Beam = (from: Position, to: Position) => void
function sweep(q: Shot, arena: Arena, m: ShotMod, length: number, beam?: Beam, clearance = false) {
  const progress = new SurfaceProgress()
  let reflected = false
  for (let i = 0; length > surfaceEpsilon; i++) {
    const leg = flightLeg(arena.map, q, length, !!(m.through || q.zoned), q.gateCd <= 0)
    const { start, end, contact } = leg
    Object.assign(q, contact > 1 ? end : lerpPos(start, end, contact))
    if (beam && (!clearance || contact <= 1 || i)) beam(start, position(q))
    if (contact > 1) return reflected ? 'redirect' : 'straight'
    if (!progress.advances(contact * length)) return 'stop'
    if (redirect(q, leg, !q.zoned && m.bounces !== 0, !!beam) === 'stop') return 'stop'
    reflected = true
    length *= 1 - contact
  }
  return reflected ? 'redirect' : 'straight'
}

// Project the last *server* sample to the age already visible to the driver.
// No stale sample should make a bolt go back to the muzzle. This is a short
// visual extrapolation. An absent flight on an acknowledged frame ends it.
function present(source: Shot, id: number, age: number, arena: Arena, target?: Position): Shot | undefined {
  // Use the flight's own finite lifetime as the horizon. A fixed lead cap
  // would visibly stop it and then move it forward in snapshot-sized steps
  // while a slow desktop or mobile network is catching up.
  const dt = Math.max(0, age - (source.maxLife - source.life))
  if (source.life <= dt) return
  const q = { ...source, id, life: source.life - dt }
  const m = arena.catalog.flags[q.flag]?.shot ?? {}
  if (q.kind === 'wave') {
    q.radius = waveRadius(m.startRadius ?? 0, areaRadius(m), q.maxLife - q.life, q.maxLife)
  } else if (q.kind === 'bolt' && dt > 0 && m.seek && target) {
    // Use only an existing host lock on a visible target. Restart the short
    // turn from each confirmed heading when the target moves or the lock changes.
    for (let left = dt; left > 1e-7; left -= DT) {
      q.gateCd = Math.max(0, q.gateCd - DT)
      turnFlight(q, target, m.seek * DT)
      if (sweep(q, arena, m, q.speed * Math.min(left, DT)) === 'stop') return
    }
  } else if (q.kind === 'bolt' && dt > 0) {
    // Suppress the exit gate until the same tick as the host simulation.
    const wait = Math.min(dt, Math.max(0, q.gateCd - DT))
    if (wait && sweep(q, arena, m, wait * q.speed) === 'stop') return
    q.gateCd = Math.max(0, q.gateCd - dt - DT)
    if (dt > wait && sweep(q, arena, m, (dt - wait) * q.speed) === 'stop') return
  }
  return q
}

export class LocalLaunches {
  readonly door: LocalDoor
  private flights = new Map<number, Preview>()
  private next = -1
  constructor(
    private readonly arena: Arena,
    private readonly id: string,
  ) {
    this.door = new LocalDoor(arena)
  }
  reset() {
    this.flights.clear()
    this.door.reset()
  }

  start(
    p: Pilot,
    view: ViewPose,
    frame: Frame,
    request: number,
    tick: number,
    now: number,
    emit: (e: GameEvent) => void,
  ) {
    const slot = readySlot(p, this.arena, frame.shots)
    if (slot < 0 || this.flights.size >= 96) return false
    const { flag, plans, reload } = volley(p, this.arena, view)
    const preview: Preview = {
      born: now,
      tick,
      slot,
      reload,
      flag,
      fired: plans.map((plan) => plan.flag),
      ids: [],
      starts: [],
      direct: [],
      confirmed: false,
    }
    this.flights.set(request, preview)
    spendSlot(p, slot, reload)
    for (const { flag, mod: m, fixed, eye, from, ahead, yaw, pitch, count } of plans) {
      for (let i = 0; i < count; i++) {
        const q = projectile(p, this.arena, this.next--, fixed ? from : eye, yaw, pitch, m, flag)
        if (preview.ids.length) q.pellet = preview.ids.length
        preview.ids.push(q.id)
        q.request = request
        const common = { who: p.id, team: p.team, shot: q.id, info: flag, request }
        if (i === 0) emit({ kind: 'fire', ...from, ...common })
        if (fixed) {
          if (q.kind === 'pod') q.y += 0.4
          if (q.kind === 'wave') emit({ kind: 'wave', ...from, ...common, value: areaRadius(m) })
        } else {
          const beam: Beam | undefined =
            q.kind === 'beam' ? (a, b) => emit({ kind: 'beam', ...a, ...common, end: b }) : undefined
          const change = sweep(q, this.arena, m, ahead, beam, true)
          if (change === 'stop') continue
          q.yaw += pelletOffset(m, i)
          if (beam) {
            sweep(q, this.arena, m, q.life * q.speed, beam)
            continue
          }
          if (change === 'straight') {
            preview.direct.push({ q, speed: q.speed, yaw: q.yaw, pitch: q.pitch })
            inheritLaunch(q, p, m.inheritVertical ?? this.arena.catalog.physics.inheritVertical)
          }
        }
        preview.starts.push(q)
      }
    }
    return true
  }

  // A sub-tick tap has a real origin immediately. The next complete motion
  // step supplies its drive velocity, including any simultaneous key release.
  finishTap(request: number, p: Pilot) {
    const flight = this.flights.get(request)
    if (!flight || flight.flag !== shotFlag(p, this.arena)) return
    for (const { q, speed, yaw, pitch } of flight.direct) {
      Object.assign(q, { speed, yaw, pitch })
      inheritLaunch(
        q,
        p,
        this.arena.catalog.flags[q.flag]?.shot.inheritVertical ?? this.arena.catalog.physics.inheritVertical,
      )
    }
  }

  receive(f: Frame, p: Pilot, now: number) {
    const received = this.door.receive(p, f.events)
    if (!this.flights.size) return received
    const events = received.filter((e) => {
      if (e.who !== this.id || !e.request || !['fire', 'beam', 'wave'].includes(e.kind)) return true
      const flight = this.flights.get(e.request)
      // A pickup on the server's launch tick can change its visual primitive.
      // Keep the new effect but never sound the same trigger twice.
      return !flight || (e.kind !== 'fire' && !flight.fired.includes(e.info ?? ''))
    })
    const active = new Set<number>()
    for (const q of f.shots) {
      if (q.owner !== this.id || !q.request) continue
      const flight = this.flights.get(q.request)
      if (flight && flight.fired.includes(q.flag)) {
        active.add(q.request)
        flight.confirmed = true
      }
    }
    for (const [request, flight] of this.flights) {
      if (
        !active.has(request) &&
        (flight.confirmed || request <= p.seq || p.hp <= 0 || now - flight.born > 1800)
      )
        this.flights.delete(request)
    }
    return events
  }

  // Shift the last confirmed reload clock forward, then reserve only input
  // edges the host has yet to see. Refused attempts refund the slot on ACK.
  reload(p: Pilot, ticksAhead: number, tick: number) {
    const elapsed = Math.max(0, ticksAhead) * DT
    const remaining = (t: number) => (t <= 0.00051 ? 0 : t)
    p.slots = p.slots.map((left) => remaining(left - elapsed))
    p.fired = Math.min(10, p.fired + elapsed)
    for (const flight of this.flights.values()) {
      if (flight.confirmed || flight.slot >= p.slots.length) continue
      const age = Math.max(0, tick - flight.tick) * DT
      p.slots[flight.slot] = Math.max(p.slots[flight.slot], remaining(flight.reload - age))
      p.fired = Math.min(p.fired, age)
      p.protected = 0
      p.reload = flight.reload
    }
    p.cooldown = Math.min(...p.slots)
  }

  draw(shots: Shot[], latest: Frame, time: number) {
    const owner = latest.pilots.find((p) => p.id === this.id)
    const tracked = owner?.lock && latest.pilots.find((p) => p.id === owner.lock)
    const target =
      owner && tracked && visible(owner, tracked, this.arena, 'radar')
        ? aimPoint(tracked, this.arena)
        : undefined
    const add = (q: Shot, flight: Preview) => {
      const id = flight.ids[q.pellet ?? 0] ?? q.id
      const visual = present(q, id, (time - flight.born) / 1000, this.arena, target)
      if (visual) shots.push(visual)
    }
    for (const flight of this.flights.values()) {
      if (flight.confirmed || time - flight.born > 1800) continue
      for (const q of flight.starts) add(q, flight)
    }
    for (const q of latest.shots) {
      if (q.owner !== this.id || !q.request) continue
      const flight = this.flights.get(q.request)
      if (flight) add(q, flight)
      else shots.push(q)
    }
  }
}
