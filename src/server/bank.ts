import type { Layout, ShotMod } from '../shared/content.js'
import { angleTo, clamp, DEG, dist, lerpPos, wrap } from '../shared/geometry.js'
import { flightLeg, redirect, traceMargin } from '../shared/surfaces.js'
import { rebounds } from '../shared/shots.js'
import type { Arena, Position, XZ } from '../shared/types.js'
import type { Contact } from './perception.js'
import type { Driver } from './sensors.js'

// Vertical faces in the public arena. A reflected target gives a candidate
// sight line. Both legs must still clear the real map, including gates and
// intervening ramps, and the first contact must have the expected normal.
interface Face extends XZ {
  nx: number
  nz: number
  width: number
  floor: number
  top: number
  mirror: boolean
}
const faces = new WeakMap<Layout, Face[]>()
function surfaces(map: Layout) {
  const old = faces.get(map)
  if (old) return old
  const list: Face[] = []
  for (const b of map.blocks) {
    if (b.shootThrough) continue
    for (let i = 0; i < 4; i++) {
      const angle = b.yaw * DEG + (i * Math.PI) / 2
      const nx = Math.cos(angle),
        nz = Math.sin(angle)
      const depth = b.size[i % 2] * 0.5 + traceMargin
      list.push({
        x: b.at[0] + nx * depth,
        z: b.at[1] + nz * depth,
        nx,
        nz,
        width: b.size[1 - (i % 2)] * 0.5,
        floor: b.floor - traceMargin,
        top: b.floor + b.height + traceMargin,
        mirror: b.reflect,
      })
    }
  }
  for (let i = 0; i < 4; i++) {
    const nx = Math.round(Math.cos((i * Math.PI) / 2)),
      nz = Math.round(Math.sin((i * Math.PI) / 2))
    const depth = map.size[i % 2] * 0.5 - traceMargin
    list.push({
      x: -nx * depth,
      z: -nz * depth,
      nx,
      nz,
      width: map.size[1 - (i % 2)] * 0.5,
      floor: 0,
      top: Infinity,
      mirror: false,
    })
  }
  faces.set(map, list)
  return list
}
function separation(p: XZ, f: Face) {
  return (p.x - f.x) * f.nx + (p.z - f.z) * f.nz
}

function occupied(a: XZ, b: XZ, allies: (Contact | Driver)[], y: number, age: number, time: number) {
  const dx = b.x - a.x,
    dz = b.z - a.z
  for (const p of allies) {
    if ('seen' in p && p.seen && (p.y > y + 1 || p.y + p.height < y - 1)) continue
    const x = p.x + age * p.vx - a.x,
      z = p.z + age * p.vz - a.z
    const u = dx - p.vx * time,
      v = dz - p.vz * time
    const t = clamp((x * u + z * v) / Math.max(0.01, u * u + v * v), 0, 1)
    if ((x - t * u) ** 2 + (z - t * v) ** 2 < 4.4 ** 2) return true
  }
  return false
}

export function bankAim(
  me: Driver,
  eye: Position,
  c: Contact,
  allies: Contact[],
  age: number,
  arena: Arena,
  mod: ShotMod,
  start: number,
  speed: number,
  reach: number,
) {
  if (
    mod.bounces === 0 ||
    mod.seek ||
    mod.through ||
    me.zoned ||
    Math.abs(me.pitch) > 0.005 ||
    ((mod.inheritVertical ?? arena.catalog.physics.inheritVertical) && Math.abs(me.vy) > 0.4) ||
    (!c.seen && (c.elevation || c.samples < 2))
  )
    return
  const left = rebounds(mod, arena.rules.ricochet)
  const instant = mod.kind === 'beam'
  const direct = dist(me, c)
  const allyRisk = arena.rules.friendlyFire || mod.allowFriendlyTransfer
  let price = Infinity,
    best: { heading: number; t: number; length: number; rate: number } | undefined
  // Only consider a short detour. A longer trip makes extrapolating an
  // anonymous radar return far too unreliable.
  const limit = Math.min(
    instant ? reach + start : (reach * speed) / ((mod.speed ?? 1) * arena.catalog.physics.shotSpeed) + start,
    direct + 80,
    170,
  )
  for (const f of surfaces(arena.map)) {
    if ((!left && !f.mirror) || eye.y < f.floor || eye.y > f.top) continue
    const d = separation(eye, f),
      other = separation(c, f)
    if (d <= 0 || other <= 0 || d + other > limit + 15) continue
    const across = (eye.x - f.x) * f.nz - (eye.z - f.z) * f.nx
    if (Math.abs(across) > f.width + limit) continue
    let t = 0,
      x = 0,
      z = 0,
      depth = 0,
      length = 0
    for (let k = 0; k < (instant ? 1 : 3); k++) {
      x = c.x + (age + t) * c.vx
      z = c.z + (age + t) * c.vz
      depth = (x - f.x) * f.nx + (z - f.z) * f.nz
      x -= 2 * depth * f.nx
      z -= 2 * depth * f.nz
      length = Math.hypot(x - eye.x, z - eye.z)
      if (!instant) t = Math.max(0, (length - start) / speed)
    }
    if (depth < 0.08 || length > limit || t > 1.52) continue
    const fraction = d / (d + depth)
    const run = length * fraction
    if (run < start + 0.45 || length - run < 1) continue
    const along = across + ((x - eye.x) * f.nz - (z - eye.z) * f.nx) * fraction
    if (Math.abs(along) > f.width - 0.2) continue
    const heading = angleTo(eye, { x, z }),
      angle = Math.abs(wrap(heading - me.yaw))
    const cost = length + angle * 48
    if (cost >= price || angle > 1.36) continue
    const q = { ...eye, yaw: heading, pitch: 0, bounces: left, gateCd: 0 }
    const leg = flightLeg(arena.map, q, length, false, true)
    if (
      !leg.wall ||
      Math.abs(leg.contact - fraction) > 1e-5 ||
      leg.wall.nx * f.nx + leg.wall.nz * f.nz < 0.9999
    )
      continue
    Object.assign(q, lerpPos(leg.start, leg.end, leg.contact))
    if (redirect(q, leg, true, instant) !== 'bounce') continue
    const out = flightLeg(arena.map, q, length - run, false, true)
    if (out.contact <= 1 || occupied(q, out.end, [me], eye.y, t * fraction, t * (1 - fraction))) continue
    if (
      allyRisk &&
      (occupied(eye, q, allies, eye.y, age, t * fraction) ||
        occupied(q, out.end, allies, eye.y, age + t * fraction, t * (1 - fraction)))
    )
      continue
    const projected = 2 * (c.vx * f.nx + c.vz * f.nz)
    const rate =
      ((c.vx - projected * f.nx - me.vx) * Math.cos(heading) +
        (c.vz - projected * f.nz - me.vz) * Math.sin(heading)) /
      length
    price = cost
    best = { heading, t, length, rate: clamp(rate, -1.2, 1.2) }
  }
  return best
}
