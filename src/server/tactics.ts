import { angleTo, cast, clamp, dist, travelGate, wrap } from '../shared/geometry.js'
import { aimPoint, launchDistance } from '../shared/vision.js'
import { areaRadius } from '../shared/shots.js'
import { type Arena, type Pilot, type XZ, type Commands } from '../shared/types.js'
import type { Contact, Observation, Skill } from './perception.js'

// Time for a simulated shot to reach a moving contact. The first segment
// to the end of the hull is swept immediately by the game.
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
  const dt = clamp(seconds, 0, 1.48)
  return { x: c.x + c.vx * dt, z: c.z + c.vz * dt, ...(c.seen ? { y: c.y } : {}) }
}
export function trackTarget(
  me: Pilot,
  rivals: Contact[],
  focus: string,
  age: number,
  skill: Skill,
  arena: Arena,
) {
  const m = arena.catalog.flags[me.flag]?.shot
  const wave = m?.kind === 'wave'
  let best = Infinity,
    chosen: Contact | undefined
  for (const c of rivals) {
    if (c.shielded || (c.zoned !== undefined && me.zoned !== c.zoned && !m?.crossZone)) continue
    if (m?.effect === 'steal' && c.seen && !c.banner && !c.carrying) continue
    const bearing = future(c, age * skill.aim)
    const r = dist(me, bearing)
    if (!c.seen && (!wave || r > areaRadius(m))) continue
    if (r > skill.range + 12) continue
    const delta = Math.abs(wrap(angleTo(me, bearing) - me.yaw))
    let value = r + delta * 48
    if (c.id === focus) value -= 14
    if (c.marked) value -= c.banner === me.team ? 95 : 39
    if (c.y > me.y + 4 && !m?.seek) value += 19
    if (value < best) {
      chosen = c
      best = value
    }
  }
  return chosen
}
function clearFriends(
  me: Pilot,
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
    if (Math.abs((point.x - me.x) * cos + (point.z - me.z) * sin) < 2.35 && Math.abs(f.y - me.y) < 2.7)
      return false
  }
  return true
}

// Only emit regular input buttons. Shot speed, steering, flight, reload and
// every hit remain under the same authoritative world rules as human play.
export function lineUp(
  me: Pilot,
  foe: Contact,
  allies: Contact[],
  age: number,
  skill: Skill,
  arena: Arena,
  cmd: Commands,
  canFire: boolean,
) {
  const { catalog, rules, map } = arena
  const mod = catalog.flags[me.flag]?.shot ?? {}
  const eye = aimPoint(me, arena)
  const near = future(foe, age * skill.aim)
  const range = Math.max(0.1, dist(near, me))
  const toward = angleTo(me, near)
  const hard = rules.friendlyFire
  if (mod.kind === 'wave') {
    const radius = areaRadius(mod)
    cmd.fire =
      canFire &&
      Math.hypot(range, eye.y - foe.y - 1) < radius * 0.91 &&
      (!hard || !allies.some((a) => dist(me, future(a, age)) < radius + 3))
    return toward
  }
  if (mod.kind === 'pod') {
    cmd.fire = canFire && range < 21 && (!hard || !allies.some((a) => dist(me, a) < areaRadius(mod) + 2))
    return toward
  }
  const straight = mod.kind === 'beam'
  const guided = !!mod.seek
  const own = me.vx * Math.sin(me.yaw) - me.vz * Math.cos(me.yaw)
  const speed = Math.max(5, catalog.physics.shotSpeed * (mod.speed ?? 1) + (straight ? 0 : own))
  const horizon = straight
    ? 0
    : interceptTime(near.x - me.x, near.z - me.z, foe.vx, foe.vz, speed, launchDistance(catalog, me.flag))
  const runtime =
    (catalog.physics.shotRange * (mod.range ?? 1)) / (catalog.physics.shotSpeed * (mod.speed ?? 1))
  const t = Math.min(horizon, 1.45)
  const predicted = future(foe, age * skill.aim + t * skill.aim * (guided ? 0.14 : 1))
  const heading = angleTo(me, predicted)
  const error = Math.abs(wrap(heading - me.yaw))
  if (guided && me.lock !== foe.id && Math.abs(wrap(toward - me.yaw)) < 0.066 + 1.15 / range) cmd.use = true
  if (
    !canFire ||
    horizon > runtime + 0.02 ||
    (straight && range > catalog.physics.shotRange * (mod.range ?? 1) + 4)
  )
    return heading
  const tracking = guided && (cmd.use || me.lock === foe.id)
  const j = age + t
  const landing =
    foe.y > 0 && Math.abs(foe.vy) > 0.24 ? Math.max(0, foe.y + foe.vy * j - 0.5 * map.gravity * j * j) : foe.y
  const at = eye.y + Math.tan(me.pitch) * range + (mod.inheritVertical ? me.vy * t : 0)
  const aligned = error < Math.atan2(1.46, range) + 0.006
  if (!((tracking && error < 0.24) || (aligned && at >= landing - 0.19 && at <= landing + foe.height + 0.18)))
    return heading
  if (
    hard &&
    !clearFriends(
      me,
      allies,
      mod.pierce ? catalog.physics.shotRange * (mod.range ?? 1) : range,
      t,
      me.yaw,
      age,
    )
  )
    return heading
  const point = { ...predicted, y: Math.max(0.12, at) }
  if (!mod.through && !me.zoned && cast(map, eye, point, 0.09, 'shot')) return heading
  if (travelGate(map, eye, point, 0)) return heading
  cmd.fire = true
  cmd.held = !!mod.repeat
  return heading
}

// A dodge is based on projected closest approach to a previously seen
// trajectory. Reflections can threaten the original driver as well.
export function threatened(me: Pilot, observation: Observation, age: number, arena: Arena) {
  const m = arena.catalog.flags[me.flag]?.motion
  if (!me.grounded || !(arena.rules.jump || m?.lift) || m?.lift === 0 || me.shield > 0 || me.protected > 0.35)
    return false
  for (const q of observation.incoming) {
    const cos = Math.cos(q.pitch),
      sx = Math.sin(q.yaw) * q.speed * cos,
      sz = -Math.cos(q.yaw) * q.speed * cos,
      sy = Math.sin(q.pitch) * q.speed
    const x = q.x + sx * age - me.x,
      z = q.z + sz * age - me.z
    const dx = sx - me.vx,
      dz = sz - me.vz
    const t = -(x * dx + z * dz) / Math.max(dx * dx + dz * dz, 1)
    if (t < 0.081 || t > 0.5 || Math.hypot(x + dx * t, z + dz * t) > 1.9 + q.radius) continue
    const y = q.y + sy * (age + t)
    if (y < me.y - 0.24 || y > me.y + 2.3 - me.buried) continue
    const target = { x: q.x + sx * (age + t), z: q.z + sz * (age + t), y }
    if (!q.through && cast(arena.map, q, target, 0.08, 'shot')) continue
    if (travelGate(arena.map, q, target, 0)) continue
    return true
  }
  return false
}
export function leadGoal(c: Contact, from: XZ): XZ {
  return future(c, Math.min(0.85, dist(c, from) * 0.022))
}
