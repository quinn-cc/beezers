import type { Block, Gate, Layout, Point, WallSign } from './content.js'
import { halfGate, gateHeight, gateSide } from './layout.js'
import { meshCast, meshClear, meshSupport } from './mesh-collision.js'
import type { Position, XZ } from './types.js'

export const TAU = Math.PI * 2
export const DEG = Math.PI / 180
export function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n))
}
export function mix(a: number, b: number, t: number) {
  return a + (b - a) * t
}
export function approach(from: number, to: number, step: number) {
  return from + clamp(to - from, -step, step)
}
export function wrap(a: number) {
  return Math.atan2(Math.sin(a), Math.cos(a))
}
export function dist(a: XZ, b: XZ) {
  return Math.hypot(a.x - b.x, a.z - b.z)
}
export function distanceTo(p: XZ, q: Point) {
  return Math.hypot(p.x - q[0], p.z - q[1])
}
export function angleTo(a: XZ, b: XZ) {
  return Math.atan2(b.x - a.x, a.z - b.z)
}
export function rotate(x: number, z: number, a: number): XZ {
  const c = Math.cos(a),
    s = Math.sin(a)
  return { x: c * x - s * z, z: s * x + c * z }
}
export function local(p: XZ, b: Pick<Block, 'at' | 'yaw'>): XZ {
  return rotate(p.x - b.at[0], p.z - b.at[1], -b.yaw * DEG)
}
export function world(u: number, v: number, b: Pick<Block, 'at' | 'yaw'>) {
  const r = rotate(u, v, b.yaw * DEG)
  return { x: b.at[0] + r.x, z: b.at[1] + r.z }
}
// A wall sign looks outward. Positive offset moves right as seen from
// outside that face. Renderers and approaching headlights use the same pose.
export function signPose(b: Block, sign: WallSign) {
  const index = { front: 0, right: 1, back: 2, left: 3 }[sign.side]
  const span = b.size[index % 2]
  const depth = b.size[1 - (index % 2)] * 0.5
  const yaw = b.yaw * DEG - (index * Math.PI) / 2
  const normal = rotate(0, 1, yaw)
  const center = rotate(sign.offset, depth, yaw)
  return { yaw, span, normal, x: b.at[0] + center.x, z: b.at[1] + center.z }
}
export function halfSize(map: Layout) {
  return { x: map.size[0] * 0.5, z: map.size[1] * 0.5 }
}
export function blockTop(b: Block, lz: number) {
  return b.floor + b.height * (b.kind === 'ramp' ? clamp(0.5 - lz / b.size[1], 0, 1) : 1)
}
// Match the circular contact area used for sliding. A tread can be on a
// sloped ledge even when the center has moved past the side. The corners
// of a rectangle expanded by the radius must not become invisible floors.
function overFootprint(l: XZ, b: Block, radius: number) {
  const dx = Math.max(0, Math.abs(l.x) - b.size[0] * 0.5)
  const dz = Math.max(0, Math.abs(l.z) - b.size[1] * 0.5)
  return dx * dx + dz * dz <= radius * radius
}
// A tank approaching a roof along a flush ramp touches the roof with its
// leading tread before its center reaches the seam. Keep the center on the
// slope, but test the adjoining face at the height of that leading tread.
export function rampContact(map: Layout, p: Position, r: number, step = 0.6) {
  for (const b of map.blocks) {
    if (b.kind !== 'ramp' || p.y > b.floor + b.height + step || p.y < b.floor - step) continue
    const l = local(p, b),
      d = b.size[1] * 0.5
    if (l.z > d + 0.01 || !overFootprint(l, b, r)) continue
    const center = blockTop(b, l.z)
    if (Math.abs(p.y - center) > step) continue
    return {
      center,
      leading: blockTop(b, l.z - r),
      slope: b.height / b.size[1],
      yaw: b.yaw * DEG,
      block: b,
      depth: l.z,
    }
  }
}
// Signed distance to a rotated rectangle, negative when inside.
export function footprint(p: XZ, b: Block) {
  const l = local(p, b),
    x = Math.abs(l.x) - b.size[0] / 2,
    z = Math.abs(l.z) - b.size[1] / 2
  return Math.hypot(Math.max(x, 0), Math.max(z, 0)) + Math.min(Math.max(x, z), 0)
}
export function inside(map: Layout, p: XZ, margin = 0) {
  return Math.abs(p.x) <= map.size[0] / 2 - margin && Math.abs(p.z) <= map.size[1] / 2 - margin
}
export function support(map: Layout, p: Position, radius = 0) {
  let level = map.surface ? meshSupport(map.surface, p, radius) : 0
  for (const b of map.blocks) {
    if (Math.abs(p.x - b.at[0]) + Math.abs(p.z - b.at[1]) > b.size[0] + b.size[1] + 2 * radius) continue
    const l = local(p, b)
    if (!overFootprint(l, b, radius)) continue
    const y = blockTop(b, l.z)
    if (y <= p.y + 0.015) level = Math.max(level, y)
  }
  return level
}
// Only a level deck sharing a ramp's upper edge can support a lifted
// leading tread. Nearby walls and buildings stay solid at every yaw.
export function joinsCrest(ramp: Block, deck: Block) {
  const y = ramp.floor + ramp.height
  if (deck.kind === 'ramp' || Math.abs(deck.floor + deck.height - y) > 0.001) return false
  // A platform can run beside a ramp and touch just one corner of its lip.
  // Probe inside both ends so the numerical tolerance cannot turn the side
  // wall into a landing. Only the deck across the slope can lift the nose.
  const half = ramp.size[0] * 0.5 - 0.01,
    top = -ramp.size[1] * 0.5
  const a = world(-half, top, ramp),
    b = world(half, top, ramp)
  return !!intersectBlock({ ...a, y }, { ...b, y }, deck, 0.002)
}
// The nose may extend over a flush roof while the center is still above
// the ramp. This also applies for the first frame of an uphill jump.
export function leadingHeight(map: Layout, p: Position, r: number, deck?: Block) {
  const plane = rampContact(map, p, r, Math.max(0.6, r))
  if (plane && p.y >= plane.center - 0.01 && (!deck || joinsCrest(plane.block, deck)))
    return Math.max(p.y, plane.leading)
  return p.y
}
export function clear(map: Layout, p: Position, r: number, h: number) {
  if (!inside(map, p, r)) return false
  if (map.surface && !meshClear(map.surface, p, r, h)) return false
  for (const b of map.blocks) {
    if (p.y + h <= b.floor + 0.001 || p.y >= b.floor + b.height - 0.001 || footprint(p, b) >= r - 0.001)
      continue
    const top = blockTop(b, local(p, b).z)
    if (p.y < top - 0.01 && leadingHeight(map, p, r, b) < top - 0.01) return false
  }
  return true
}

export interface Intersection {
  t: number
  nx: number
  ny: number
  nz: number
  block?: Block
  reflect?: boolean
}
// Clip a segment against the convex half-spaces of an oriented prism. A slope
// adds one inclined plane. All callers get the first face and its world normal.
export function intersectBlock(from: Position, to: Position, b: Block, margin = 0): Intersection | null {
  const u = local(from, b),
    v = local(to, b)
  const w = b.size[0] / 2 + margin,
    d = b.size[1] / 2 + margin
  let start = 0,
    end = 1,
    nx = 0,
    ny = 0,
    nz = 0
  function clip(origin: number, delta: number, limit: number, x: number, y: number, z: number) {
    const dist = limit - origin
    if (Math.abs(delta) < 1e-9) return dist >= 0
    const t = dist / delta
    if (delta < 0) {
      if (t > start) {
        start = t
        nx = x
        ny = y
        nz = z
      }
    } else end = Math.min(end, t)
    return start <= end
  }
  const dx = v.x - u.x,
    dz = v.z - u.z,
    dy = to.y - from.y
  if (
    !clip(u.x, dx, w, 1, 0, 0) ||
    !clip(-u.x, -dx, w, -1, 0, 0) ||
    !clip(u.z, dz, d, 0, 0, 1) ||
    !clip(-u.z, -dz, d, 0, 0, -1) ||
    !clip(-from.y, -dy, -b.floor + margin, 0, -1, 0)
  )
    return null
  const slope = b.kind === 'ramp' ? b.height / b.size[1] : 0
  if (
    !clip(
      from.y + slope * u.z,
      dy + slope * dz,
      b.floor + (slope ? b.height / 2 : b.height) + margin,
      0,
      1,
      slope,
    )
  )
    return null
  if (end < 1e-7) return null
  const n = rotate(nx, nz, b.yaw * DEG)
  const len = Math.hypot(n.x, ny, n.z) || 1
  return { t: start, nx: n.x / len, ny: ny / len, nz: n.z / len, block: b }
}
export function cast(
  map: Layout,
  from: Position,
  to: Position,
  margin = 0,
  mode: 'solid' | 'shot' | 'boundary' = 'solid',
) {
  let best: Intersection | null = null
  const cx = (from.x + to.x) / 2,
    cz = (from.z + to.z) / 2
  const hx = Math.abs(from.x - to.x) / 2 + margin,
    hz = Math.abs(from.z - to.z) / 2 + margin
  if (mode === 'solid') {
    // Movement stays inside the play area at every altitude.
    const ex = map.size[0] / 2 - margin,
      ez = map.size[1] / 2 - margin
    if (Math.abs(to.x) > ex)
      best = {
        t: clamp((Math.sign(to.x) * ex - from.x) / (to.x - from.x || 1), 0, 1),
        nx: -Math.sign(to.x),
        ny: 0,
        nz: 0,
      }
    if (Math.abs(to.z) > ez) {
      const t = clamp((Math.sign(to.z) * ez - from.z) / (to.z - from.z || 1), 0, 1)
      if (!best || t < best.t) best = { t, nx: 0, ny: 0, nz: -Math.sign(to.z) }
    }
  }
  // The play-area limit and its decorative rim constrain tanks only.
  // Shots can leave at any height and only hit ground inside the map.
  if (to.y < margin) {
    const t = clamp((from.y - margin) / (from.y - to.y || 1), 0, 1)
    if ((!best || t < best.t) && (mode === 'solid' || inside(map, lerpPos(from, to, t), -margin)))
      best = { t, nx: 0, ny: 1, nz: 0 }
  }
  if (mode === 'boundary') return best
  if (map.surface) {
    const hit = meshCast(map.surface, from, to, margin, mode === 'shot')
    // Some authored reflectors are exactly flush with the world edge.
    if (hit && (!best || hit.t < best.t || (hit.reflect && hit.t <= best.t + 1e-9))) best = hit
  }
  for (const b of map.blocks) {
    if (
      (mode === 'shot' && b.shootThrough) ||
      Math.min(from.y, to.y) > b.floor + b.height + margin ||
      Math.max(from.y, to.y) < b.floor - margin
    )
      continue
    const bound = (b.size[0] + b.size[1]) * 0.5
    if (Math.abs(cx - b.at[0]) > hx + bound || Math.abs(cz - b.at[1]) > hz + bound) continue
    const hit = intersectBlock(from, to, b, margin)
    if (hit && (!best || hit.t < best.t || (b.reflect && hit.t <= best.t + 1e-9))) best = hit
  }
  return best
}

// One transform for both transit and the view through an aperture.
export function gateLink(a: Gate, b: Gate, side: 1 | -1) {
  const out = b.exit ? gateSide(b.exit) : side
  const reverse = side === out
  return {
    out,
    turn: (b.yaw - a.yaw + (reverse ? 180 : 0)) * DEG,
    sx: ((reverse ? -1 : 1) * halfGate(b)) / halfGate(a),
    sy: gateHeight(b) / gateHeight(a),
  }
}

export function travelGate(map: Layout, from: Position, to: Position, radius: number) {
  let hit: { t: number; exit: Gate; turn: number; next: Position } | null = null
  for (const pair of map.gates)
    for (let i = 0; i < 2; i++) {
      const a = pair[i],
        b = a.loop ? a : pair[1 - i]
      const h = gateHeight(a),
        f = a.floor ?? 0
      if (Math.max(from.y, to.y) < f - 0.001 || Math.min(from.y, to.y) > f + h) continue
      const u = local(from, a),
        v = local(to, a)
      if (u.z > 0 === v.z > 0 || u.z === v.z) continue
      const side = u.z > 0 ? 1 : -1
      if (a.entry && gateSide(a.entry) !== side) continue
      const t = u.z / (u.z - v.z),
        x = mix(u.x, v.x, t),
        y = mix(from.y, to.y, t) - f
      if (Math.abs(x) > halfGate(a) - radius * 0.55 || y < -0.001 || y > h - radius || (hit && hit.t <= t))
        continue
      // Facing the same side at both ends reverses both local axes. Map
      // normalized aperture coordinates so that links can change size.
      const { out, turn, sx, sy } = gateLink(a, b, side)
      const exit = world(x * sx, out * (radius + 0.35 + (b.halfDepth ?? 0)), b)
      const level = (b.floor ?? 0) + Math.max(0, y) * sy
      hit = { t, exit: b, turn, next: { ...exit, y: level } }
    }
  return hit
}

// Clip a line segment to a yaw-aligned box, including both end faces.
export function hitVehicle(
  from: Position,
  to: Position,
  target: Position & { yaw: number; buried?: number },
  rx: number,
  rz: number,
  h: number,
  margin: number,
) {
  const height = Math.max(0.01, h - (target.buried ?? 0))
  const rel = rotate(from.x - target.x, from.z - target.z, -target.yaw)
  const dir = rotate(to.x - from.x, to.z - from.z, -target.yaw)
  let near = 0,
    far = 1
  const axis = (x: number, d: number, bound: number) => {
    if (Math.abs(d) < 1e-10) return Math.abs(x) <= bound
    const mid = -x / d,
      span = bound / Math.abs(d)
    near = Math.max(near, mid - span)
    far = Math.min(far, mid + span)
    return near <= far
  }
  return axis(rel.x, dir.x, rx + margin) &&
    axis(rel.z, dir.z, rz + margin) &&
    axis(from.y - target.y - height * 0.5, to.y - from.y, height * 0.5 + margin)
    ? near
    : Infinity
}

// Move the line into the target's reference frame. A normal shot uses
// a sphere centred midway up the tank with a vertical broad phase. A
// blade-shaped hull uses the projectile width for head-on contact.
export function strike(
  from: Position,
  to: Position,
  target: Position & { yaw: number; buried?: number },
  size: { radius: number; length: number; h: number; blade: boolean },
  width: number,
  previous?: Position,
  guided = false,
) {
  const start = previous
    ? {
        x: from.x + (target.x - previous.x),
        y: from.y + (target.y - previous.y),
        z: from.z + (target.z - previous.z),
      }
    : from
  // A lowered cab compresses toward the treads. Ground stays the lower
  // face of the hit volume, including on platforms.
  const y = target.y,
    height = Math.max(0.01, size.h - (target.buried ?? 0))
  const r = size.radius * 0.99
  if (
    Math.max(start.x, to.x) < target.x - r ||
    Math.min(start.x, to.x) > target.x + r ||
    Math.max(start.z, to.z) < target.z - r ||
    Math.min(start.z, to.z) > target.z + r
  )
    return Infinity
  if (size.blade) return hitVehicle(start, to, target, width, size.length, size.h, 0)
  if (!guided && (Math.max(start.y, to.y) < y || Math.min(start.y, to.y) > y + height)) return Infinity
  const dx = to.x - start.x,
    dy = to.y - start.y,
    dz = to.z - start.z
  const x = start.x - target.x,
    z = start.z - target.z,
    h = start.y - y - height * 0.5
  const q = x * x + z * z + h * h - r * r
  if (q <= 0) return 0
  const length2 = dx * dx + dy * dy + dz * dz
  const toward = -(x * dx + h * dy + z * dz)
  if (toward <= 0 || length2 < 1e-14) return Infinity
  const d = toward * toward - length2 * q
  if (d < 0) return Infinity
  const t = q / (toward + Math.sqrt(d))
  return t <= 1 ? t : Infinity
}

export function lerpPos(a: Position, b: Position, t: number) {
  return { x: mix(a.x, b.x, t), y: mix(a.y, b.y, t), z: mix(a.z, b.z, t) }
}
export function randomSeed(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}
