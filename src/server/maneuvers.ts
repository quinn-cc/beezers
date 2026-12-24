import { angleTo, cast, clamp, dist, strike, support, wrap } from '../shared/geometry.js'
import { extents, move } from '../shared/motion.js'
import { newPilot } from '../shared/pilots.js'
import { DT, HZ, neutral, position, type Arena, type Pilot, type Position, type XZ } from '../shared/types.js'
import { roadSpeed } from './evasion.js'
import { forecast, type Segment } from './flight-path.js'
import { localCourse } from './navigation.js'
import type { Contact, Observation } from './perception.js'
import type { Driver } from './sensors.js'

export interface Maneuver {
  drive: number
  turn: number
  jump: boolean
  landing?: Position
}
function point(s: Segment, t: number) {
  const dt = t - s.start
  return { x: s.from.x + s.vx * dt, y: s.from.y + s.vy * dt, z: s.from.z + s.vz * dt }
}

// A scratch pilot from the cockpit estimate. No live pilot, input queues,
// timers on another driver or actual future homing directions enter a trial.
function copy(p: Driver) {
  return Object.assign(newPilot(p, '', '', p.team, ''), p)
}
function flights(view: Observation, age: number, arena: Arena) {
  return view.incoming.flatMap(({ trail }) =>
    forecast(arena.map, trail)
      .filter((s) => s.end > age && s.start < age + 7 && s.end > trail.unarmed)
      .map((s) => ({ segment: s, trail })),
  )
}
export class Trial {
  private paths
  private size
  private local?: Arena
  constructor(
    private p: Driver,
    private arena: Arena,
    view: Observation,
    private age: number,
  ) {
    this.paths = flights(view, age, arena)
    this.size = extents(arena.catalog.flags[p.flag]?.motion)
    const { map, catalog, rules } = arena
    if (
      map.blocks.length > 16 &&
      Math.hypot(this.size.length, this.size.r) < 8 &&
      roadSpeed(p, arena) * DT < 4
    )
      this.local = { map, catalog, rules }
  }
  private course(body: Pilot) {
    if (!this.local) return this.arena
    this.local.map = localCourse(this.arena.map, body)
    return this.local
  }
  private hit(a: Position, b: Pilot, time: number) {
    const end = this.age + time
    for (const { trail, segment: s } of this.paths) {
      const start = Math.max(end - DT, s.start, trail.unarmed)
      const stop = Math.min(end, s.end)
      if (stop <= start) continue
      const from = point(s, start),
        to = point(s, stop)
      if (Number.isFinite(strike(from, to, b, this.size, trail.radius, a, trail.guided))) return true
    }
    return false
  }

  private input(drive: number, turn: number, jump = false) {
    const sign =
      this.arena.catalog.flags[this.p.flag]?.motion.invert && this.arena.rules.difficulty !== 'rookie'
        ? -1
        : 1
    return { ...neutral(), jump, drive: drive * sign, turn: turn * sign }
  }

  road(drive: number, turn: number) {
    const body = copy(this.p)
    const cmd = this.input(drive, turn)
    for (let k = 1; k <= Math.ceil(HZ * 0.83); k++) {
      const last = position(body)
      const e = move(body, cmd, this.course(body))
      if (e.warp || !body.grounded || this.hit(last, body, k * DT)) return false
    }
    return true
  }

  // Walk every host tick through touchdown. Test the first second on
  // the new surface as well, so a second shot at the landing matters.
  jump(drive: number, turn: number) {
    return this.arc(drive, turn, true)
  }
  glide(drive: number, turn: number) {
    return this.arc(drive, turn, false)
  }
  private arc(drive: number, turn: number, jump: boolean) {
    const body = copy(this.p)
    const cmd = this.input(drive, turn, jump)
    for (let k = 1; k <= 6 * HZ; k++) {
      const last = position(body)
      const e = move(body, cmd, this.course(body))
      if (e.warp || (cmd.jump && !e.jump) || this.hit(last, body, k * DT)) return
      cmd.jump = false
      if (!body.grounded) continue
      const landing = position(body)
      for (let n = 1; n <= HZ && this.paths.length; n++) {
        if (this.hit(landing, body, (k + n) * DT)) return
      }
      return { drive, turn, jump, landing, time: k * DT, yaw: body.yaw }
    }
  }
}

// Estimate the lane an enemy could fire down at touchdown and a second
// later. A radar dot has neither a yaw nor a precise shooting altitude.
export function landingRisk(landing: Position, rivals: Contact[], arena: Arena) {
  let risk = 0
  for (const c of rivals) {
    const mod = c.identified && arena.catalog.flags[c.identified]
    const d = dist(c, landing)
    if (d > 130) continue
    if (!c.seen) {
      risk += Math.max(0, 34 - d)
      continue
    }
    let cost = 0
    for (const dt of [0, 1]) {
      const estimate = { x: c.x + c.vx * dt, y: c.y + 1.3, z: c.z + c.vz * dt }
      const gap = dist(estimate, landing)
      const angle =
        c.facing === undefined ? Math.PI / 2 : Math.abs(wrap(angleTo(estimate, landing) - c.facing))
      const level = Math.abs(c.y - landing.y) < 2.4
      if (!level && !(mod && mod.shot.seek)) continue
      if (
        !(mod && mod.shot.through) &&
        cast(arena.map, estimate, { ...landing, y: landing.y + 1.3 }, 0.09, 'shot')
      )
        continue
      const close = Math.max(0, 40 - gap)
      const lane = Math.max(0, 1 - angle / 0.9) * Math.max(0, 110 - gap)
      cost = Math.max(cost, close * 1.6 + lane)
    }
    risk += cost
  }
  return risk
}

export function dodgeOnRoad(trial: Trial, drive: number, turn: number, preferred?: number) {
  // At high speed a curve can evade a shot which blocks all three
  // straight options. Keep the current course if it is already safe.
  const options = [[drive, turn]]
  if (preferred !== undefined) options.push([preferred, 0])
  options.push([0, 0], [1, 0], [-0.5, 0], [1, 1], [1, -1], [-0.5, -1], [-0.5, 1], [0.5, 0])
  for (let i = 0; i < options.length; i++) {
    const [d, t] = options[i]
    if (options.some(([x, y], j) => j < i && d === x && t === y)) continue
    if (trial.road(d, t)) return { drive: d, turn: t, jump: false }
  }
}

// Find launch speeds on the current heading that can land on a higher
// surface. The estimate only proposes candidates; actual movement checks
// walls, low ceilings, edge contact, water, gates and flight modifiers.
function platforms(p: Driver, arena: Arena, waypoint: XZ) {
  const { map, catalog } = arena
  const mod = catalog.flags[p.flag]?.motion
  const impulse = catalog.physics.jump * (mod?.lift ?? 1) + (!p.grounded && mod?.air ? Math.min(0, p.vy) : 0)
  const gravity = map.gravity * (mod?.gravity ?? 1)
  const apex = p.y + (impulse * impulse) / (2 * gravity)
  const speed = roadSpeed(p, arena)
  const options: { drive: number; cost: number }[] = []
  for (const limit of [1, -catalog.physics.reverse]) {
    for (let gap = 6; gap <= Math.min(145, (Math.abs(limit) * 2 * impulse * speed) / gravity); gap += 3) {
      const d = gap * Math.sign(limit)
      const q = { x: p.x + d * Math.sin(p.yaw), z: p.z - d * Math.cos(p.yaw), y: apex }
      const y = support(map, q)
      if (y < p.y + 1) continue
      const time = (impulse + Math.sqrt(Math.max(0, impulse ** 2 - 2 * gravity * (y - p.y)))) / gravity
      const drive = d / (speed * time)
      if (Math.abs(drive) > Math.abs(limit)) continue
      options.push({ drive, cost: dist(q, waypoint) - y })
    }
  }
  return options.sort((a, b) => a.cost - b.cost).map((v) => v.drive)
}

// Wings can change course without spending another jump. A new return
// might cut across the original landing, even after a safe takeoff.
export function steerFlight(trial: Trial, drive: number, turn: number, rivals: Contact[], arena: Arena) {
  for (const [d, t] of [
    [drive, turn],
    [1, 0],
    [-0.5, 0],
    [0, 0],
    [1, 1],
    [1, -1],
  ]) {
    const arc = trial.glide(d, t)
    if (arc && landingRisk(arc.landing, rivals, arena) < 68) return arc
  }
}

export function escapeJump(
  trial: Trial,
  p: Driver,
  waypoint: XZ,
  rivals: Contact[],
  arena: Arena,
  drive: number,
) {
  const choices: number[] = []
  for (const d of platforms(p, arena, waypoint)) {
    if (!choices.some((s) => Math.abs(s - d) < 0.08)) choices.push(d)
    if (choices.length === 3) break
  }
  const reverse = -Math.min(0.5, arena.catalog.physics.reverse)
  const raised = choices.length
  choices.push(1, reverse, clamp(drive, reverse, 1), 0.55, 0)
  let best: ReturnType<Trial['jump']>,
    score = -Infinity
  let index = 0
  for (const d of new Set(choices)) {
    // Once a safe roof is available, skip the open-ground fallbacks.
    if (index++ >= raised && score > 51) break
    const result = trial.jump(d, 0)
    if (!result) continue
    const { landing } = result
    const gain = landing.y - p.y
    // A single tread hanging on a lip counts as contact in the physics.
    // Prefer a platform with enough room to brake and turn after landing.
    const stable =
      gain > 1 &&
      [
        [2, 0],
        [-2, 0],
        [0, 2],
        [0, -2],
      ].every(
        ([dx, dz]) =>
          Math.abs(support(arena.map, { x: landing.x + dx, z: landing.z + dz, y: landing.y }) - landing.y) <
          0.3,
      )
    const progress = clamp(dist(p, waypoint) - dist(landing, waypoint), -60, 60)
    const value =
      (stable ? 48 : gain > 1 ? -8 : 0) +
      Math.min(12, gain) +
      0.23 * progress +
      Math.min(12, dist(p, landing) * 0.4) -
      landingRisk(landing, rivals, arena)
    if (value > score) {
      best = result
      score = value
    }
  }
  return best
}
