import type { Block, Layout } from './content.js'
import type { Position, XZ } from './types.js'
import { DEG, blockTop } from './geometry.js'

export interface HullSize {
  r: number
  length: number
  h: number
}
export function outline(yaw: number, size: HullSize) {
  const x = Math.cos(yaw),
    z = Math.sin(yaw)
  return {
    x,
    z,
    r: size.r,
    length: size.length,
    h: size.h,
    hx: Math.abs(x) * size.r + Math.abs(z) * size.length,
    hz: Math.abs(z) * size.r + Math.abs(x) * size.length,
  }
}
export type Outline = ReturnType<typeof outline>

// Test the block axes and both tread axes. A diagonal hull may graze
// a wall with just its nose. The world AABB only rejects distant pairs.
export function hullContact(p: XZ, b: Block, h: Outline, tolerance = 0) {
  const w = b.size[0] * 0.5,
    d = b.size[1] * 0.5,
    dx = p.x - b.at[0],
    dz = p.z - b.at[1]
  if (Math.abs(dx) > w + d + h.hx + tolerance || Math.abs(dz) > w + d + h.hz + tolerance) return
  const angle = b.yaw * DEG,
    x = Math.cos(angle),
    z = Math.sin(angle)
  const u = dx * x + dz * z,
    v = -dx * z + dz * x
  const c = h.x * x + h.z * z,
    s = h.z * x - h.x * z,
    ax = Math.abs(c),
    az = Math.abs(s)
  const spanX = ax * h.r + az * h.length,
    spanZ = ax * h.length + az * h.r
  const px = w + spanX - Math.abs(u),
    pz = d + spanZ - Math.abs(v)
  if (px < -tolerance || pz < -tolerance) return
  const across = h.x * dx + h.z * dz,
    along = -h.z * dx + h.x * dz
  const pa = h.r + ax * w + az * d - Math.abs(across),
    pl = h.length + az * w + ax * d - Math.abs(along)
  if (pa < -tolerance || pl < -tolerance) return
  const depth = Math.min(px, pz, pa, pl)
  let nx: number, nz: number, sign: number
  if (depth === px) {
    nx = x
    nz = z
    sign = u
  } else if (depth === pz) {
    nx = -z
    nz = x
    sign = v
  } else if (depth === pa) {
    nx = h.x
    nz = h.z
    sign = across
  } else {
    nx = -h.z
    nz = h.x
    sign = along
  }
  if (sign < 0) {
    nx = -nx
    nz = -nz
  }
  return { nx, nz, depth, u, v, spanZ }
}

// Capture the current deck once. At a seam this can mean two or more
// tiles. Keep their indices through the fall so a descending ramp cannot
// catch the moving hull again. Other decks still provide normal support.
export function currentFloor(map: Layout, p: Position, h: Outline) {
  const support: number[] = []
  if (p.y <= 0.001) return support
  for (const [i, b] of map.blocks.entries()) {
    if (p.y < b.floor - 0.015 || p.y > b.floor + b.height + 0.015) continue
    const hit = hullContact(p, b, h, 0.001)
    if (hit && Math.abs(blockTop(b, hit.v) - p.y) <= 0.015) support.push(i)
  }
  return support
}

// Floor support uses the same overlap as wall and ceiling contacts so
// a corner cannot become an invisible floor when the driver turns.
export function hullSupport(map: Layout, p: Position, h: Outline, skip?: readonly number[]) {
  let floor = 0
  for (let i = 0; i < map.blocks.length; i++) {
    if (skip?.includes(i)) continue
    const b = map.blocks[i]
    if (b.floor > p.y + 0.015 || b.floor + b.height <= floor) continue
    const hit = hullContact(p, b, h, 1e-6)
    if (!hit) continue
    const y = blockTop(b, hit.v)
    if (y <= p.y + 0.015) floor = Math.max(floor, y)
  }
  return floor
}
export function hullRamp(map: Layout, p: Position, h: Outline, step = 0.6) {
  for (const b of map.blocks) {
    if (b.kind !== 'ramp' || p.y > b.floor + b.height + step || p.y < b.floor - step) continue
    const hit = hullContact(p, b, h)
    if (!hit) continue
    const center = blockTop(b, hit.v)
    if (Math.abs(p.y - center) > step) continue
    return {
      block: b,
      center,
      depth: hit.v,
      yaw: b.yaw * DEG,
      span: hit.spanZ,
      leading: blockTop(b, hit.v - hit.spanZ),
    }
  }
}
export function noseHeight(map: Layout, p: Position, h: Outline) {
  const plane = hullRamp(map, p, h, Math.max(h.hx, h.hz, 0.6))
  return plane && p.y >= plane.center - 0.01 ? Math.max(p.y, plane.leading) : p.y
}
export function hullClear(map: Layout, p: Position, h: Outline) {
  if (Math.abs(p.x) + h.hx > map.size[0] / 2 + 1e-9 || Math.abs(p.z) + h.hz > map.size[1] / 2 + 1e-9)
    return false
  for (const b of map.blocks) {
    if (p.y + h.h <= b.floor + 0.001 || p.y >= b.floor + b.height - 0.001) continue
    const hit = hullContact(p, b, h)
    if (!hit || hit.depth <= 0.000001) continue
    const top = blockTop(b, hit.v)
    if (p.y < top - 0.01 && noseHeight(map, p, h) < top - 0.01) return false
  }
  return true
}
