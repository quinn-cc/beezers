import { meshCast } from '../shared/mesh-collision.js'
import type { Block, Layout } from '../shared/content.js'
import type { Position } from '../shared/types.js'
import { DEG, blockTop, intersectBlock, local, clamp, lerpPos } from '../shared/geometry.js'

export const soundSpeed = 343
export interface Arrival {
  order: 0 | 1 | 2
  metres: number
  gain: number
  pan: number
  delay: number
  cutoff: number
}
type Face = { b: Block; n: Position; offset: number; gain: number; cutoff: number }
const cache = new WeakMap<Layout, { blocks: Block[]; faces: Face[] }>()
const distance = (a: Position, b: Position) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
export const audibleGain = 0.009

// Share the direct and reflected sound's spreading loss. Start at a finite
// pressure near the tank, then approach 1/r and taper out before the map cull.
export function worldGain(source: Position, ear: Position) {
  const metres = distance(source, ear)
  return (0.62 / Math.hypot(1, metres / 14)) * clamp((200 - metres) / 56, 0, 1)
}
const dot = (n: Position, p: Position) => n.x * p.x + n.y * p.y + n.z * p.z
const side = (face: Face, p: Position) => dot(face.n, p) - face.offset
const move = (p: Position, n: Position, k: number) => ({
  x: p.x + n.x * k,
  y: p.y + n.y * k,
  z: p.z + n.z * k,
})
const mirror = (p: Position, f: Face) => move(p, f.n, -2 * side(f, p))

// Acoustic estimates per surface. A smooth pane returns more of the
// original high frequencies than a rough rock face or a stack of crates.
const finishes: Record<Block['kind'], [number, number]> = {
  glass: [0.74, 12000],
  tower: [0.63, 7750],
  hangar: [0.65, 8650],
  rock: [0.37, 3050],
  crate: [0.4, 4400],
  ramp: [0.52, 6200],
  barrier: [0.61, 7320],
  bridge: [0.55, 7000],
}
function facesOf(map: Layout) {
  const prior = cache.get(map)
  if (prior?.blocks === map.blocks) return prior.faces
  const faces: Face[] = []
  for (const b of map.blocks) {
    const a = b.yaw * DEG,
      c = Math.cos(a),
      s = Math.sin(a)
    const [gain, cutoff] = finishes[b.finish === 'crystal' ? 'glass' : b.kind]
    const mid = { x: b.at[0], y: b.floor, z: b.at[1] }
    const plane = (n: Position, h: number) => faces.push({ b, n, offset: dot(n, mid) + h, gain, cutoff })
    for (const sign of [-1, 1]) {
      plane({ x: sign * c, y: 0, z: sign * s }, b.size[0] * 0.5)
      if (b.kind !== 'ramp' || sign < 0) plane({ x: -sign * s, y: 0, z: sign * c }, b.size[1] * 0.5)
    }
    if (b.floor > 0.02) plane({ x: 0, y: -1, z: 0 }, 0)
    const slope = b.kind === 'ramp' ? b.height / b.size[1] : 0
    const length = Math.hypot(1, slope)
    plane(
      { x: (-s * slope) / length, y: 1 / length, z: (c * slope) / length },
      (b.height * (slope ? 0.5 : 1)) / length,
    )
  }
  cache.set(map, { faces, blocks: map.blocks })
  return faces
}

// Intersect an image-source ray with the bounded polygon, including
// wedge sides, raised undersides and pitched roofs.
function contact(f: Face, image: Position, to: Position) {
  const from = side(f, image),
    end = side(f, to)
  if (from > -0.025 || end < 0.025) return
  const p = lerpPos(image, to, -from / (end - from))
  const b = f.b,
    l = local(p, b)
  if (
    Math.abs(l.x) > b.size[0] * 0.5 + 0.001 ||
    Math.abs(l.z) > b.size[1] * 0.5 + 0.001 ||
    p.y < b.floor - 0.001 ||
    p.y > blockTop(b, l.z) + 0.001
  )
    return
  return p
}
function obstruction(map: Layout, a: Position, b: Position, limit = 1) {
  let count = 0
  if (map.surface) {
    const hit = meshCast(map.surface, a, b, 0, false)
    if (hit && hit.t < 0.999999 && ++count >= limit) return count
  }
  const cx = (a.x + b.x) * 0.5,
    cz = (a.z + b.z) * 0.5,
    hx = Math.abs(a.x - b.x) * 0.5,
    hz = Math.abs(a.z - b.z) * 0.5
  const y0 = Math.min(a.y, b.y),
    y1 = Math.max(a.y, b.y)
  for (const block of map.blocks) {
    if (y0 > block.floor + block.height || y1 < block.floor) continue
    const r = (block.size[0] + block.size[1]) * 0.5
    if (Math.abs(cx - block.at[0]) > hx + r || Math.abs(cz - block.at[1]) > hz + r) continue
    // A millimetre inset avoids counting the reflector at either endpoint.
    const hit = intersectBlock(a, b, block, -0.001)
    // Two Overthruster tanks in the same solid have no intervening wall.
    // A ray that starts inside but exits the solid does cross one.
    if (hit?.t === 0 && intersectBlock(b, a, block, -0.001)?.t === 0) continue
    if (hit && hit.t < 0.999999 && ++count >= limit) break
  }
  return count
}
export const earLag = (pan: number) => 0.00063 * Math.abs(pan)
export function panFrom(p: Position, ear: Position, yaw: number) {
  const x = p.x - ear.x,
    z = p.z - ear.z
  return clamp((x * Math.cos(yaw) + z * Math.sin(yaw)) / Math.max(0.6, distance(p, ear)), -0.96, 0.96)
}

// A sound event traces once from its real position. Every return has its
// own direction, propagation delay and filtered copy of the same recording.
export function traceSound(map: Layout, source: Position, ear: Position, yaw: number, own = false) {
  const d = distance(source, ear),
    baseTime = own ? 0 : d / soundSpeed
  const occluders = own ? 0 : obstruction(map, source, ear, 3)
  const direct: Arrival = {
    order: 0,
    metres: d,
    gain: occluders ? 0.52 ** occluders : 1,
    pan: own ? 0 : panFrom(source, ear, yaw),
    delay: baseTime,
    cutoff: occluders ? 1950 / occluders : 0,
  }
  const rays = [direct]
  if (d > 154) return rays
  const candidates: { f: Face; cost: number }[] = []
  for (const f of facesOf(map)) {
    const a = side(f, source),
      b = side(f, ear)
    if (a <= 0.025 || b <= 0.025 || a + b > d + 106) continue
    // Perpendicular distances lower-bound a first-order path. Penalize
    // far-away coplanar faces without losing long nearby walls.
    const block = f.b,
      dx = source.x + ear.x - 2 * block.at[0],
      dz = source.z + ear.z - 2 * block.at[1]
    const excess = Math.max(0, Math.hypot(dx, dz) - Math.hypot(...block.size))
    const cost = Math.sqrt(d * d + 4 * a * b) + 0.52 * excess
    if (cost > d + 118) continue
    let i = candidates.length
    while (i && candidates[i - 1].cost > cost) i--
    if (i < 22) {
      candidates.splice(i, 0, { f, cost })
      if (candidates.length > 22) candidates.pop()
    }
  }
  const returns: Arrival[] = []
  const append = (n: 1 | 2, last: Position, length: number, gain: number, cutoff: number) => {
    const extra = length - d
    if (extra < 1.05 || extra > 109) return
    const pressure = ((gain * (d + 12)) / (length + 12)) * Math.exp(-0.0048 * length)
    if (pressure < 0.014) return
    const delay = baseTime + extra / soundSpeed
    returns.push({
      order: n,
      metres: length,
      pan: panFrom(last, ear, yaw),
      delay,
      gain: pressure,
      cutoff: cutoff / (1 + length * 0.006),
    })
  }
  for (const [i, { f }] of candidates.entries()) {
    const image = mirror(source, f)
    const point = contact(f, image, ear)
    if (point && !obstruction(map, source, point) && !obstruction(map, point, ear)) {
      const length = distance(image, ear)
      const incidence = Math.min(1, (side(f, source) + side(f, ear)) / Math.max(length, 0.001))
      append(1, point, length, f.gain * (0.41 + 0.47 * incidence), f.cutoff)
    }
    // Limit the second-order search to the nearest surfaces. Both
    // reflection points must exist and all three legs must be clear.
    if (i >= 6 || d > 96) continue
    for (let j = 0; j < Math.min(6, candidates.length); j++) {
      const other = candidates[j].f
      if (other.b === f.b || side(other, image) <= 0.025) continue
      const second = mirror(image, other)
      const length = distance(second, ear)
      if (length > d + 98) continue
      const last = contact(other, second, ear)
      if (!last) continue
      const first = contact(f, image, last)
      if (
        !first ||
        obstruction(map, source, first) ||
        obstruction(map, first, last) ||
        obstruction(map, last, ear)
      )
        continue
      append(2, last, length, 0.55 * f.gain * other.gain, 0.65 * Math.min(f.cutoff, other.cutoff))
    }
  }
  // Coplanar surfaces at a seam can describe the same path twice.
  returns.sort((a, b) => b.gain - a.gain)
  let budget = 0.81
  for (const arrival of returns) {
    if (rays.length >= 5 || budget < 0.018) break
    if (rays.some((r) => Math.abs(r.delay - arrival.delay) < 0.0025 && Math.abs(r.pan - arrival.pan) < 0.13))
      continue
    arrival.gain = Math.min(budget, arrival.gain)
    budget -= arrival.gain
    rays.push(arrival)
  }
  return rays
}
