import type { Block, Layout } from './content.js'
import type { Position, XZ } from './types.js'
import { DEG, blockTop, clamp, local, joinsCrest } from './geometry.js'
import { meshFloors, meshObstacle, meshSupport } from './mesh-collision.js'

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

// An elevated wedge has zero thickness at the low end. Extending
// its support under an overhanging tread creates an invisible ledge
// when the tank should already be on the next incline. Keep the full
// footprint for ceilings and for treads approaching on level ground.
export function drivingContact(p: Position, b: Block, h: Outline, tolerance = 0, support = false) {
  const hit = hullContact(p, b, h, tolerance)
  if (
    hit &&
    b.kind === 'ramp' &&
    b.floor > 0 &&
    hit.v > b.size[1] / 2 + tolerance &&
    (support || p.y < b.floor)
  )
    return
  return hit
}

function ease(n: number) {
  const x = clamp(n, 0, 1)
  // Uniform load across the contact patch, with a short eased section
  // at either end so entering or leaving the seam doesn't kick the camera.
  if (x < 0.12) return (x * x) / (2 * 0.12 * 0.88)
  if (x > 0.88) return 1 - ((1 - x) * (1 - x)) / (2 * 0.12 * 0.88)
  return (x - 0.06) / 0.88
}

// At a flared ramp exit the outer tread can be on the level deck while
// the inner tread still touches the wedge. Distribute the load smoothly
// across the two instead of tilting the hull until the last corner leaves.
// The narrow band begins just inside the edge. Only a matching, adjoining
// flat surface can hold the tank up, never a freestanding ramp or wall.
function shoulder(map: Layout, p: XZ, h: Outline, b: Block, u: number, v: number) {
  const band = Math.min(b.size[0] * 0.36, Math.max(0.44, 1.2 * h.r))
  const side = Math.abs(u) - 0.5 * b.size[0]
  const distance = v + b.size[1] * 0.5
  if (side <= -band || distance <= 0 || distance > 3 * Math.hypot(h.r, h.length)) return 0
  const top = b.floor + b.height
  const overhang = Math.hypot(h.r, h.length)
  const lateral = ease((side + band) / (band + 0.86 * h.r))
  let blend = 0
  for (const flat of map.blocks) {
    if (flat.kind === 'ramp' || Math.abs(flat.floor + flat.height - top) > 0.001) continue
    const joint = hullContact(p, flat, h, 2 * overhang)
    if (!joint || !joinsCrest(b, flat)) continue
    if (joint.depth >= 0) return lateral
    // Move support toward the leading contact as the outer track
    // approaches the lip. Taper this effect along two wheelbases.
    const front = clamp(distance + joint.depth, 0, overhang)
    const gain = front * clamp(1 + joint.depth / (2 * overhang), 0, 1)
    blend = Math.max(blend, gain / distance)
  }
  return lateral * blend
}

export function drivingTop(map: Layout, p: XZ, h: Outline, b: Block, at = local(p, b)) {
  const y = blockTop(b, at.z)
  if (b.kind !== 'ramp') return y
  return y + (b.floor + b.height - y) * shoulder(map, p, h, b, at.x, at.z)
}

// Capture the current deck once. At a seam this can mean two or more
// tiles. Keep their indices through the fall so a descending ramp cannot
// catch the moving hull again. Other decks still provide normal support.
export function currentFloor(map: Layout, p: Position, h: Outline) {
  const support: number[] = []
  if (p.y <= 0.001) return support
  if (map.surface) meshFloors(map.surface, p, h, support)
  for (const [i, b] of map.blocks.entries()) {
    if (p.y < b.floor - 0.015 || p.y > b.floor + b.height + 0.015) continue
    const hit = drivingContact(p, b, h, 0.001, true)
    if (hit && Math.abs(drivingTop(map, p, h, b, { x: hit.u, z: hit.v }) - p.y) <= 0.015) support.push(i)
  }
  return support
}

// Floor support uses the same overlap as wall and ceiling contacts so
// a corner cannot become an invisible floor when the driver turns.
export function hullSupport(map: Layout, p: Position, h: Outline, skip?: readonly number[]) {
  let floor = map.surface ? meshSupport(map.surface, p, h, skip) : 0
  for (let i = 0; i < map.blocks.length; i++) {
    if (skip?.includes(i)) continue
    const b = map.blocks[i]
    if (b.floor > p.y + 0.015 || b.floor + b.height <= floor) continue
    const hit = drivingContact(p, b, h, 1e-6, true)
    if (!hit) continue
    const y = drivingTop(map, p, h, b, { x: hit.u, z: hit.v })
    // An airborne hull can drop in below the blended ride height.
    // The physical wedge remains solid in that case.
    const surface = y <= p.y + 0.015 ? y : blockTop(b, hit.v)
    if (surface <= p.y + 0.015) floor = Math.max(floor, surface)
  }
  return floor
}
export function hullRamp(map: Layout, p: Position, h: Outline, step = 0.6, origin?: Position) {
  let overhang
  for (const b of map.blocks) {
    if (b.kind !== 'ramp' || p.y > b.floor + b.height + step || p.y < b.floor - step) continue
    const hit = drivingContact(p, b, h, 0, true)
    if (!hit) continue
    const level = shoulder(map, p, h, b, hit.u, hit.v)
    const raw = blockTop(b, hit.v)
    const center = raw + (b.floor + b.height - raw) * level
    if (level >= 1 && p.y >= center - 0.001) continue
    // On a steep descent the vertical movement of a substep can exceed
    // the usual seam tolerance. The caller also checks the starting height.
    const change = Math.abs(p.y - center)
    if (
      change > step &&
      (!origin || change > (Math.hypot(p.x - origin.x, p.z - origin.z) * b.height) / b.size[1] + 0.025)
    )
      continue
    const plane = {
      block: b,
      level,
      center,
      depth: hit.v,
      yaw: b.yaw * DEG,
      span: hit.spanZ,
      leading: blockTop(b, hit.v - hit.spanZ),
    }
    // At a change in grade, prefer the wedge under the center of the
    // chassis over one that only touches the end of the tracks.
    if (hit.v >= -b.size[1] * 0.5 && hit.v < b.size[1] * 0.5) return plane
    overhang ??= plane
  }
  return overhang
}
export function noseHeight(map: Layout, p: Position, h: Outline, deck: Block) {
  const plane = hullRamp(map, p, h, Math.max(h.hx, h.hz, 0.6))
  return plane && p.y >= plane.center - 0.01 && joinsCrest(plane.block, deck)
    ? Math.max(p.y, plane.leading)
    : p.y
}
// 0 is clear, -1 is the map boundary. Solid IDs start at 1, blocks first
// and then meshes, so a listener and a sound source can identify the same wall.
export function hullObstacle(map: Layout, p: Position, h: Outline) {
  if (Math.abs(p.x) + h.hx > map.size[0] / 2 + 1e-9 || Math.abs(p.z) + h.hz > map.size[1] / 2 + 1e-9)
    return -1
  const mesh = meshObstacle(map, p, h, h.h)
  if (mesh) return mesh
  for (let i = 0; i < map.blocks.length; i++) {
    const b = map.blocks[i]
    if (p.y + h.h <= b.floor + 0.001 || p.y >= b.floor + b.height - 0.001) continue
    const hit = drivingContact(p, b, h)
    if (!hit || hit.depth <= 0.000001) continue
    const top = blockTop(b, hit.v)
    // Use the same vertical tolerance as slide(). A turn beside a deck
    // must stop before the wall resolver has to push the new corner back.
    if (p.y < top - 0.001 && noseHeight(map, p, h, b) < top - 0.001) return i + 1
  }
  return 0
}
export function hullClear(map: Layout, p: Position, h: Outline) {
  return hullObstacle(map, p, h) === 0
}
