import { bankAim } from './bank.js'
import { guidedLane } from './perch.js'
import { closestThreat, evade } from './evasion.js'
export { closestThreat, evade, type Danger } from './evasion.js'
import { angleTo, cast, clamp, dist, support, travelGate, wrap } from '../shared/geometry.js'
import { aimPoint, launchDistance } from '../shared/vision.js'
import { areaRadius, armingDelay } from '../shared/shots.js'
import { extents, insideCover } from '../shared/motion.js'
import { HZ, type Arena, type XZ, type Commands } from '../shared/types.js'
import type { Contact, Observation, Skill } from './perception.js'
import type { Driver } from './sensors.js'

// The first segment to the end of the hull is swept immediately by the game.
export function interceptTime(x: number, z: number, vx: number, vz: number, speed: number, start: number) {
  const c = x * x + z * z - start * start
  if (c <= 0) return 0
  const b = x * vx + z * vz - speed * start,
    a = vx * vx + vz * vz - speed * speed
  const d = b * b - a * c
  if (d <= 0 || Math.sqrt(d) <= b) return Infinity
  return c / (Math.sqrt(d) - b)
}

function future(c: Contact, seconds: number) {
  const dt = clamp(seconds, 0, 1.8)
  return { x: c.x + c.vx * dt, z: c.z + c.vz * dt, ...(c.seen ? { y: c.y } : {}) }
}

export function recognized(c: Contact, arena: Arena) {
  return c.identified ? arena.catalog.flags[c.identified] : undefined
}

// Infer flight from two visible poses and the known floor. A tank parked
// on a deck, rolling down a ramp and crossing the apex all look different.
// Never query the other driver's grounded bit, jump count or jump button.
export function elevationAt(c: Contact, seconds: number, arena: Arena, samplePeriod: number) {
  if (!c.seen) return 0
  const { map } = arena
  const dt = clamp(seconds, 0, 2)
  const start = support(map, { x: c.x, y: c.y + 0.27, z: c.z })
  const estimate = future(c, dt)
  const floor = support(map, { ...estimate, y: c.y + 0.25 })
  const rising = c.y - start > 0.36 || Math.abs(c.vy) > 10
  if (!rising) {
    const step = clamp(c.vy * dt, -6, 6)
    const deck = support(map, { ...estimate, y: c.y + Math.max(0, step) + 0.42 })
    if (Math.abs(deck - c.y - step) < 0.68) return deck
    if (Math.abs(start - floor) < 0.36) return floor
    return Math.max(floor, c.y + step - map.gravity * dt * dt * 0.5)
  }
  if (c.samples < 2) return c.y
  const g = map.gravity * (recognized(c, arena)?.motion.gravity ?? 1)
  // A difference of two samples estimates speed half a sample ago.
  const vy = c.vy - g * samplePeriod * 0.5
  return Math.max(floor, c.y + vy * dt - 0.5 * g * dt * dt)
}

export function trackTarget(
  me: Driver,
  rivals: Contact[],
  focus: string,
  age: number,
  skill: Skill,
  arena: Arena,
  preferred?: Contact,
) {
  const m = arena.catalog.flags[me.flag]?.shot
  const use = arena.catalog.flags[me.flag]?.use
  const wave = m?.kind === 'wave'
  let best = Infinity,
    chosen: Contact | undefined
  for (const c of rivals) {
    if (c.shielded) continue
    if (
      c.seen &&
      !!c.zoned !== me.zoned &&
      !m?.crossZone &&
      !(c.zoned && use?.kind === 'door' && use.hitZoned)
    )
      continue
    if (m?.effect === 'steal' && c.seen && !c.teamFlag && !c.carrying) continue
    const bearing = future(c, age * skill.aim)
    const r = dist(me, bearing)
    if (r > skill.range + 12) continue
    const delta = Math.abs(wrap(angleTo(me, bearing) - me.yaw))
    let obstructed = false
    if (!c.seen && !wave) {
      // A forward radar return is enough to start a turn. Don't assume
      // the altitude of a high/low arrow or see through an opaque wall.
      if (skill.aim < 0.65 || delta > 0.92 || r > 102 || c.elevation !== 0 || m?.effect === 'steal') continue
      const eye = aimPoint(me, arena)
      obstructed = !m?.through && !me.zoned && !!cast(arena.map, eye, { ...bearing, y: eye.y }, 0.09, 'shot')
      // A bank can only use the delayed dot. We never request a look at
      // the driver on the other side of the obstruction.
      if (obstructed && (skill.aim < 0.9 || m?.seek || m?.bounces === 0 || c.samples < 2)) continue
    }
    if (!c.seen && wave && r > areaRadius(m)) continue
    let value = r + delta * 39 + (c.seen || wave ? 0 : 18)
    if (obstructed) value += 39
    if (c.id === focus) value -= 14
    if (c.marked) value -= c.teamFlag === me.team ? 95 : 39
    const threat = recognized(c, arena)
    if (c === preferred) value -= 95
    if (
      (c.beam || threat?.shot.passCloaked) &&
      !me.marked &&
      arena.catalog.flags[me.flag]?.sight.cloak === 'always'
    )
      value -= 350
    if (m?.seek && c.locked) value -= 45
    if (threat?.shot.kind === 'wave' && r < areaRadius(threat.shot) + 18) value -= 33
    if (threat?.chassis.ram && r < 35) value -= 24
    if (threat?.shot.seek || threat?.shot.pierce) value -= 11
    if (threat?.chassis.shield) value += 6
    if (
      !m?.seek &&
      !wave &&
      c.seen &&
      Math.abs(elevationAt(c, age + r / arena.catalog.physics.shotSpeed, arena, skill.cadence / HZ) - me.y) >
        3
    )
      value += 27
    if (value < best) {
      chosen = c
      best = value
    }
  }
  return chosen
}

function clearFriends(
  me: Driver,
  allies: Contact[],
  range: number,
  flight: number,
  heading: number,
  age: number,
) {
  const sin = Math.sin(heading),
    cos = Math.cos(heading)
  for (const f of allies) {
    const run = (f.x - me.x) * sin - (f.z - me.z) * cos
    if (run < -0.3 || run > range + 3) continue
    const t = age + clamp(run / range, 0, 1) * flight
    const point = future(f, t)
    if (
      Math.abs((point.x - me.x) * cos + (point.z - me.z) * sin) < 2.55 &&
      (!f.seen || Math.abs(f.y - me.y) < 2.7)
    )
      return false
  }
  return true
}

// The learned and scripted policies can both reason about angular error,
// travel time and vertical overlap. Only the scripted one uses the firing
// thresholds below. A permissive geometry check is shared for ally safety.
export function estimateAim(
  me: Driver,
  foe: Contact,
  allies: Contact[],
  age: number,
  skill: Skill,
  arena: Arena,
) {
  const { catalog, rules, map } = arena
  const flag = catalog.flags[me.flag]
  const mod = flag?.shot ?? {}
  const door = foe.zoned && flag?.use?.kind === 'door' && flag.use.hitZoned ? flag.use : undefined
  const eye = aimPoint(me, arena)
  const near = future(foe, age * skill.aim)
  const range = Math.max(0.1, dist(near, me))
  const toward = angleTo(me, near)
  const hard = rules.friendlyFire
  const area = mod.kind === 'wave' || mod.kind === 'pod'
  const guided = !!mod.seek
  const straight = mod.kind === 'beam'
  const sin = Math.sin(me.yaw),
    cos = Math.cos(me.yaw)
  const own = me.vx * sin - me.vz * cos
  const cross = me.vx * cos + me.vz * sin
  const baseSpeed = door
    ? (door.speed ?? catalog.physics.shotSpeed * (door.speedScale ?? 1))
    : catalog.physics.shotSpeed * (mod.speed ?? 1)
  const speed = Math.max(5, baseSpeed * Math.cos(me.pitch) + (straight ? 0 : own))
  const start = launchDistance(catalog, me.flag)
  const horizon =
    straight || area ? 0 : interceptTime(near.x - me.x, near.z - me.z, foe.vx, foe.vz, speed, start)
  const reach = door
    ? Math.min(door.range ?? Infinity, (catalog.physics.shotRange * baseSpeed) / catalog.physics.shotSpeed)
    : catalog.physics.shotRange * (mod.range ?? 1)
  const t = Math.min(horizon, 1.5)
  const predicted = future(foe, age * skill.aim + t * skill.aim * (guided ? 0.14 : 1))
  const adjust = guided ? 0 : cross * t
  const heading = area
    ? toward
    : angleTo(me, { x: predicted.x - adjust * cos, z: predicted.z - adjust * sin })
  const error = wrap(heading - me.yaw)
  const rate = clamp(
    ((foe.vx - me.vx) * Math.cos(toward) + (foe.vz - me.vz) * Math.sin(toward)) / range,
    -1.2,
    1.2,
  )
  const lock = guided && !foe.locked && Math.abs(wrap(toward - me.yaw)) < 0.122
  const tracking = guided && (foe.locked || lock)
  const bottom = foe.seen ? elevationAt(foe, age + t, arena, skill.cadence / HZ) : me.y
  const at =
    eye.y +
    Math.tan(me.pitch) * dist(me, predicted) +
    ((door ? door.inheritVertical : (mod.inheritVertical ?? catalog.physics.inheritVertical)) ? me.vy * t : 0)
  const vertical = at - (bottom + foe.height * 0.5)
  const size = extents(recognized(foe, arena)?.motion)
  const width =
    skill.aim >= 0.9 && !size.blade
      ? clamp(size.radius * (foe.seen ? 0.62 : 0.54), 0.6, 2.75)
      : clamp(size.r + 0.32, size.blade ? 0.5 : 0.64, 1.72)
  const point = { x: predicted.x, z: predicted.z, y: Math.max(0.12, at) }
  const arcRadius = mod.kind === 'pod' ? 21 : areaRadius(mod)
  const separation = Math.hypot(range, eye.y - bottom - 1)
  const obstructed =
    !area &&
    (tracking && foe.seen
      ? !guidedLane(me, { ...predicted, y: bottom + foe.height * 0.65 }, arena)
      : (!(door ? door.through : mod.through) && !me.zoned && !!cast(map, eye, point, 0.09, 'shot')) ||
        (!door && !!travelGate(map, eye, point, 0)))
  const bank =
    !door && obstructed && skill.aim >= 0.9
      ? bankAim(me, eye, foe, allies, age, arena, mod, start, speed, reach)
      : undefined
  // A short flight against a nearly steady bearing leaves less time
  // for a target to change course. Keep the tighter margin for banks,
  // radar-only contacts, narrow hulls and shots requiring a large lead.
  const closeShot =
    skill.aim >= 0.9 &&
    !area &&
    !bank &&
    !guided &&
    range < 53 &&
    Math.abs(rate) < 0.26 &&
    Math.abs(foe.vy) < 0.8
  const safe = area
    ? !hard || !allies.some((a) => dist(me, future(a, age)) < areaRadius(mod) + 3)
    : horizon <= reach / baseSpeed + 0.02 &&
      (!straight || range <= reach + start) &&
      (!guided || horizon >= armingDelay(mod) * 0.9) &&
      (!(hard || mod.allowFriendlyTransfer) ||
        clearFriends(me, allies, mod.pierce ? reach : range, t, me.yaw, age)) &&
      !obstructed
  return {
    range,
    distance: bank?.length ?? range,
    bank: !!bank,
    obstructed: obstructed && !bank,
    heading: bank?.heading ?? heading,
    error: bank ? wrap(bank.heading - me.yaw) : error,
    rate: bank?.rate ?? rate,
    t: bank?.t ?? t,
    tracking,
    lock,
    vertical: bank
      ? eye.y -
        (foe.seen ? elevationAt(foe, age + bank.t, arena, skill.cadence / HZ) : me.y) -
        foe.height * 0.5
      : vertical,
    width: closeShot && foe.seen && !size.blade ? Math.min(4, size.radius * 0.86) : width,
    closeShot,
    safe: !!bank || safe,
    area,
    separation,
    arcRadius,
  }
}
export type Aim = ReturnType<typeof estimateAim>

// A clear bank assumes perfect alignment. While still turning, the real
// path can miss that face or come back at us. Also give longer flights a
// second sighting for a velocity estimate before spending a slot.
export function canRelease(a: Aim, foe: Contact, skill: Skill) {
  if (!a.safe) return false
  if (a.bank && Math.abs(Math.sin(a.error) * a.distance) >= a.width * 0.88) return false
  // On descent, a bolt that just grazes the predicted underside can
  // arrive before touchdown. Wait for a deeper overlap with the hull.
  if (skill.aim >= 0.9 && foe.seen && foe.vy < -0.8 && !a.area && !a.tracking && a.vertical < -foe.height / 8)
    return false
  return !(skill.aim >= 0.9 && foe.samples < 2 && !a.tracking && a.t > 0.36)
}

export function wantsShot(a: Aim, foe: Contact) {
  if (a.area) return a.separation < a.arcRadius * 0.91
  if (a.tracking && Math.abs(a.error) < 0.23) return true
  if (!foe.seen && (foe.samples < 2 || a.range > (a.bank ? 102 : 66))) return false
  // Waiting for a second look is worth it for a distant crossing tank.
  if (foe.samples < 2 && a.t > 0.52) return false
  return (
    Math.abs(a.error) < Math.atan2(a.width, a.distance) + 0.006 &&
    Math.abs(a.vertical) < foe.height * 0.5 + 0.17
  )
}

export function lineUp(
  me: Driver,
  foe: Contact,
  allies: Contact[],
  age: number,
  skill: Skill,
  arena: Arena,
  cmd: Commands,
  canFire: boolean,
) {
  const a = estimateAim(me, foe, allies, age, skill, arena)
  if (a.lock) cmd.use = true
  cmd.fire = canFire && canRelease(a, foe, skill) && wantsShot(a, foe)
  cmd.held = cmd.fire && !!arena.catalog.flags[me.flag]?.shot.repeat
  return a.heading
}

export function canLeap(me: Driver, arena: Arena) {
  const m = arena.catalog.flags[me.flag]?.motion
  if (!(arena.rules.jump || m?.lift !== undefined || m?.bounce) || m?.lift === 0 || insideCover(me, arena))
    return false
  if (!me.grounded && (me.jumps >= (m?.jumps ?? 0) || me.vy > 0)) return false
  const top = me.y + extents(m).h - 0.03
  // Don't waste a jump under a low ceiling.
  return !cast(arena.map, { x: me.x, z: me.z, y: top }, { x: me.x, z: me.z, y: top + 2.3 }, 0.02, 'solid')
}

export function threatened(me: Driver, observation: Observation, age: number, arena: Arena) {
  return canLeap(me, arena) && evade(me, closestThreat(me, observation, age, arena), arena)
}

export function leadGoal(c: Contact, from: XZ): XZ {
  return future(c, Math.min(0.85, dist(c, from) * 0.022))
}
