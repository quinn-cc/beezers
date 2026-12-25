import { worldMesh } from './world-mesh.js'
import type { Layout } from './content.js'
import type { ApocalypseFace, ApocalypsePoint as Point } from './apocalypse.js'
import { triangulate } from './triangulate.js'
import { meshFloorNormal as slope, stopAscent, treadDepth } from './slopes.js'
import type { Intersection } from './geometry.js'
import type { Outline } from './hull.js'
import type { Motion, Position } from './types.js'

// The importer, renderer and collision solver share this immutable surface.
// Keep the tree out of room snapshots, map documents and per-tick state.
type Box = { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number }
type Triangle = Box & {
  a: Point
  b: Point
  c: Point
  nx: number
  ny: number
  nz: number
  d: number
  face: ApocalypseFace
  floor: number
  oneWay: boolean
  shellFloor: number
}
type Node = Box & ({ items: Triangle[] } | { left: Node; right: Node })
type Search = (t: Triangle) => boolean | void
type Shape = Outline | number
const epsilon = 1e-6
const level = 0.001

function index(items: Triangle[]): Node {
  const box = { x0: Infinity, y0: Infinity, z0: Infinity, x1: -Infinity, y1: -Infinity, z1: -Infinity }
  for (const t of items) {
    box.x0 = Math.min(box.x0, t.x0)
    box.x1 = Math.max(box.x1, t.x1)
    box.y0 = Math.min(box.y0, t.y0)
    box.y1 = Math.max(box.y1, t.y1)
    box.z0 = Math.min(box.z0, t.z0)
    box.z1 = Math.max(box.z1, t.z1)
  }
  if (items.length <= 8) return { ...box, items }
  const w = box.x1 - box.x0,
    h = box.y1 - box.y0,
    d = box.z1 - box.z0
  if (d >= w && d >= h) items.sort((a, b) => a.z0 + a.z1 - b.z0 - b.z1)
  else if (w >= h) items.sort((a, b) => a.x0 + a.x1 - b.x0 - b.x1)
  else items.sort((a, b) => a.y0 + a.y1 - b.y0 - b.y1)
  const mid = items.length >> 1
  return { ...box, left: index(items.slice(0, mid)), right: index(items.slice(mid)) }
}

function triangle(face: ApocalypseFace, a: Point, b: Point, c: Point): Triangle | undefined {
  const u = b[0] - a[0],
    v = b[1] - a[1],
    w = b[2] - a[2]
  const x = c[0] - a[0],
    y = c[1] - a[1],
    z = c[2] - a[2]
  let nx = v * z - w * y,
    ny = w * x - u * z,
    nz = u * y - v * x
  const len = Math.hypot(nx, ny, nz)
  if (len < 1e-10) return
  nx /= len
  ny /= len
  nz /= len
  return {
    face,
    a,
    b,
    c,
    nx,
    ny,
    nz,
    d: nx * a[0] + ny * a[1] + nz * a[2],
    oneWay: false,
    shellFloor: 0,
    x0: Math.min(a[0], b[0], c[0]),
    y0: Math.min(a[1], b[1], c[1]),
    z0: Math.min(a[2], b[2], c[2]),
    x1: Math.max(a[0], b[0], c[0]),
    y1: Math.max(a[1], b[1], c[1]),
    z1: Math.max(a[2], b[2], c[2]),
    // Block floors use non-negative indices in the same movement packet.
    floor: -1 - face.mesh,
  }
}

const trees = new Map<string, Node>()
function surfaces(surface: string) {
  const previous = trees.get(surface)
  if (previous) return previous
  const items: Triangle[] = []
  for (const mesh of worldMesh(surface).meshes) {
    const solid = mesh.faces.filter((f) => !f.driveThrough)
    // A few authored ledges have only a floor (jump through from below)
    // or an underside. Such a sheet has no lateral wall or solid interior.
    const oneWay = solid.every((f) => f.normal[1] >= slope) || solid.every((f) => f.normal[1] <= -slope)
    let shellFloor = Infinity
    for (const f of solid) for (const v of f.vertices) shellFloor = Math.min(shellFloor, v[1])
    for (const face of mesh.faces) {
      if (face.driveThrough && face.shootThrough) continue
      const ids = triangulate(face)
      for (let i = 0; i < ids.length; i += 3) {
        const p = face.vertices
        const t = triangle(face, p[ids[i]], p[ids[i + 1]], p[ids[i + 2]])
        if (t) {
          t.oneWay = oneWay
          t.shellFloor = shellFloor
          items.push(t)
        }
      }
    }
  }
  const tree = index(items)
  trees.set(surface, tree)
  return tree
}

function overlaps(a: Box, b: Box) {
  return a.x1 >= b.x0 && a.x0 <= b.x1 && a.z1 >= b.z0 && a.z0 <= b.z1 && a.y1 >= b.y0 && a.y0 <= b.y1
}
function query(node: Node, bounds: Box, visit: Search): boolean {
  if (!overlaps(node, bounds)) return false
  if ('items' in node) {
    for (const t of node.items) if (overlaps(t, bounds) && visit(t)) return true
    return false
  }
  return query(node.left, bounds, visit) || query(node.right, bounds, visit)
}
function around(p: Position, shape: Shape, y0: number, y1: number): Box {
  const x = (typeof shape === 'number' ? shape : shape.hx) + epsilon
  const z = (typeof shape === 'number' ? shape : shape.hz) + epsilon
  return { x0: p.x - x, x1: p.x + x, z0: p.z - z, z1: p.z + z, y0, y1 }
}

// A projected point is inside the triangle if all three oriented edge
// planes contain it. The test also works for a sphere center offset along n.
function edgeSide(a: Point, b: Point, t: Triangle, x: number, y: number, z: number) {
  const u = b[0] - a[0],
    v = b[1] - a[1],
    w = b[2] - a[2]
  return (
    (v * t.nz - w * t.ny) * (x - a[0]) +
      (w * t.nx - u * t.nz) * (y - a[1]) +
      (u * t.ny - v * t.nx) * (z - a[2]) <=
    epsilon
  )
}
function contains(t: Triangle, x: number, y: number, z: number) {
  return edgeSide(t.a, t.b, t, x, y, z) && edgeSide(t.b, t.c, t, x, y, z) && edgeSide(t.c, t.a, t, x, y, z)
}

// Sweep a shot against the plane, finite edges and corners. A plane-only
// expansion misses glancing impacts and closes narrow holes at the edges.
export function meshCast(
  surface: string,
  from: Position,
  to: Position,
  margin: number,
  shot: boolean,
): Intersection | null {
  const dx = to.x - from.x,
    dy = to.y - from.y,
    dz = to.z - from.z
  const span = dx * dx + dy * dy + dz * dz
  if (span < 1e-20) return null
  const r = Math.max(0, margin),
    pad = r + epsilon
  const bounds = {
    x0: Math.min(from.x, to.x) - pad,
    x1: Math.max(from.x, to.x) + pad,
    y0: Math.min(from.y, to.y) - pad,
    y1: Math.max(from.y, to.y) + pad,
    z0: Math.min(from.z, to.z) - pad,
    z1: Math.max(from.z, to.z) + pad,
  }
  let best: Intersection | null = null
  let limit = 1 + 1e-10
  function hit(t: Triangle, time: number, nx: number, ny: number, nz: number) {
    limit = time
    best = { t: Math.min(time, 1), nx, ny, nz, reflect: t.face.ricochet }
  }
  function edge(t: Triangle, a: Point, b: Point) {
    const u = b[0] - a[0],
      v = b[1] - a[1],
      w = b[2] - a[2]
    const x = from.x - a[0],
      y = from.y - a[1],
      z = from.z - a[2]
    const along = (x * u + y * v + z * w) / (u * u + v * v + w * w)
    const rate = (dx * u + dy * v + dz * w) / (u * u + v * v + w * w)
    // One endpoint per edge is enough for the three corner spheres.
    for (let side = 0; side < 2; side++) {
      const A = side ? x : x - along * u,
        B = side ? y : y - along * v,
        C = side ? z : z - along * w
      const U = side ? dx : dx - rate * u,
        V = side ? dy : dy - rate * v,
        W = side ? dz : dz - rate * w
      const approach = A * U + B * V + C * W
      if (approach >= 0) continue
      const speed = U * U + V * V + W * W
      const discriminant = approach * approach - speed * (A * A + B * B + C * C - r * r)
      if (discriminant < 0 || speed < 1e-20) continue
      const time = Math.max(0, (-approach - Math.sqrt(discriminant)) / speed)
      if (time >= limit) continue
      const at = along + rate * time
      if (!side && (at < 0 || at > 1)) continue
      const nx = A + U * time,
        ny = B + V * time,
        nz = C + W * time
      const len = Math.hypot(nx, ny, nz)
      if (len > 1e-10) hit(t, time, nx / len, ny / len, nz / len)
    }
  }
  query(surfaces(surface), bounds, (t) => {
    if (shot ? t.face.shootThrough : t.face.driveThrough) return
    const signed = t.nx * from.x + t.ny * from.y + t.nz * from.z - t.d
    const speed = t.nx * dx + t.ny * dy + t.nz * dz
    if (Math.abs(signed) > pad && (signed * speed >= 0 || Math.abs(signed) > pad + Math.abs(speed) * limit))
      return
    if (Math.abs(speed) > 1e-12 && signed * speed < 0) {
      const sign = signed < 0 ? -1 : 1
      const time = Math.max(0, (sign * r - signed) / speed)
      if (time >= limit) return
      if (contains(t, from.x + dx * time, from.y + dy * time, from.z + dz * time)) {
        hit(t, time, sign * t.nx, sign * t.ny, sign * t.nz)
        return
      }
    }
    if (r > 0) {
      edge(t, t.a, t.b)
      edge(t, t.b, t.c)
      edge(t, t.c, t.a)
    }
  })
  return best
}

// Cut a triangle exactly to a slab. The remaining convex polygon can
// project to an edge or even a point, both valid contact candidates.
function clip(points: Point[], x: number, y: number, z: number, d: number) {
  const out: Point[] = []
  let a = points[points.length - 1]
  if (!a) return points
  let before = x * a[0] + y * a[1] + z * a[2] - d
  for (const b of points) {
    const after = x * b[0] + y * b[1] + z * b[2] - d
    if (before < 0 !== after < 0) {
      const k = before / (before - after)
      out.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k])
    }
    if (after >= 0) out.push(b)
    a = b
    before = after
  }
  return out
}

function pointDistanceSq(a: Point, b: Point, x: number, z: number) {
  const u = b[0] - a[0],
    v = b[2] - a[2]
  const k = Math.max(0, Math.min(1, ((x - a[0]) * u + (z - a[2]) * v) / (u * u + v * v || 1)))
  return (a[0] + k * u - x) ** 2 + (a[2] + k * v - z) ** 2
}
function inCircle(points: Point[], p: Position, r: number) {
  let positive = false,
    negative = false
  let a = points.at(-1)
  if (!a) return false
  for (const b of points) {
    if (pointDistanceSq(a, b, p.x, p.z) <= r * r) return true
    const side = (b[0] - a[0]) * (p.z - a[2]) - (b[2] - a[2]) * (p.x - a[0])
    if (side > epsilon) positive = true
    if (side < -epsilon) negative = true
    a = b
  }
  return positive !== negative
}

// Separating axes of both tread directions and every clipped polygon
// edge. This also handles nearly vertical walls with a zero-width projection.
function contact(points: Point[], p: Position, h: Outline, tolerance = 0) {
  let depth = Infinity,
    nx = 0,
    nz = 0
  function separate(x: number, z: number) {
    const span = h.r * Math.abs(x * h.x + z * h.z) + h.length * Math.abs(z * h.x - x * h.z)
    let low = Infinity,
      high = -Infinity
    for (const v of points) {
      const s = (v[0] - p.x) * x + (v[2] - p.z) * z
      low = Math.min(low, s)
      high = Math.max(high, s)
    }
    const d = Math.min(span + high, span - low)
    if (d <= tolerance) return true
    if (d < depth) {
      depth = d
      const sign = high < -low ? 1 : -1
      nx = x * sign
      nz = z * sign
    }
    return false
  }
  if (separate(h.x, h.z) || separate(-h.z, h.x)) return
  let a = points[points.length - 1]
  for (const b of points) {
    const x = b[2] - a[2],
      z = a[0] - b[0]
    const length = Math.hypot(x, z)
    if (length > epsilon && separate(x / length, z / length)) return
    a = b
  }
  return { nx, nz, depth }
}

function projected(t: Triangle, x: number, z: number) {
  return (t.d - t.nx * x - t.nz * z) / t.ny
}
function intersects(t: Triangle, p: Position, h: Shape) {
  // Adjacent faces on a ridge can slope in opposing directions. Extrapolating
  // either plane past its triangle would create a second, invisible crest.
  if (t.ny >= slope && t.ny < 1 - epsilon) return contains(t, p.x, projected(t, p.x, p.z), p.z)
  if (typeof h === 'number') {
    if (h === 0) return contains(t, p.x, projected(t, p.x, p.z), p.z)
    return inCircle([t.a, t.b, t.c], p, h)
  }
  return !!contact([t.a, t.b, t.c], p, h, -epsilon)
}

// The ride height is taken at the center of the wheelbase, clamped to
// the face ends for a tread overhanging a lip. Use the same plane to set
// the cockpit tilt, gravity contact and any velocity inherited on launch.
function height(t: Triangle, p: Position) {
  return t.y1 === t.y0 ? t.y0 : Math.min(t.y1, Math.max(t.y0, projected(t, p.x, p.z)))
}
function underfoot(surface: string, p: Position, h: Shape, skip?: readonly number[]) {
  let best: Triangle | undefined,
    floor = 0
  query(surfaces(surface), around(p, h, 0, p.y + 0.015), (t) => {
    if (t.face.driveThrough || t.ny < slope || t.y1 < floor || skip?.includes(t.floor)) return
    const y = height(t, p)
    if (y + epsilon < floor || y > p.y + 0.015 || !intersects(t, p, h)) return
    if (best && y <= floor + epsilon && (best.face.physics || best.ny >= t.ny)) return
    floor = y
    best = t
  })
  return { floor, face: best }
}
export function meshSupport(surface: string, p: Position, h: Shape, skip?: readonly number[]) {
  return underfoot(surface, p, h, skip).floor
}
export function meshGround(surface: string, p: Position, h: Outline) {
  const { floor, face } = underfoot(surface, p, h)
  return face && Math.abs(floor - p.y) < 0.025 ? face : undefined
}
export function meshFloors(surface: string, p: Position, h: Outline, ids: number[]) {
  query(surfaces(surface), around(p, h, p.y - 0.015, p.y + 0.015), (t) => {
    if (
      !t.face.driveThrough &&
      t.ny >= slope &&
      !ids.includes(t.floor) &&
      Math.abs(height(t, p) - p.y) < 0.015 &&
      intersects(t, p, h)
    )
      ids.push(t.floor)
  })
}

function slice(t: Triangle, lo: number, hi: number) {
  let points = [t.a, t.b, t.c]
  if (t.y0 < lo) points = clip(points, 0, 1, 0, lo)
  if (t.y1 > hi) points = clip(points, 0, -1, 0, -hi)
  return points
}

// A spawn, growing hull or authoritative correction can start completely
// inside a closed shell. An outward crossing above the hull foot, with no
// closer underside in that shell, means the point lies in solid material.
function enclosingMesh(surface: string, p: Position) {
  const y = p.y + level
  const crossings = new Map<number, { y: number; up: boolean }>()
  query(surfaces(surface), around(p, 0, y, Infinity), (t) => {
    if (t.oneWay || t.face.driveThrough || t.shellFloor >= y - epsilon || Math.abs(t.ny) < epsilon) return
    const at = projected(t, p.x, p.z)
    if (at < y || !contains(t, p.x, at, p.z)) return
    const prev = crossings.get(t.floor)
    if (!prev || at < prev.y) crossings.set(t.floor, { y: at, up: t.ny > 0 })
  })
  for (const [floor, cross] of crossings) if (cross.up) return -floor
  return 0
}

// The negative floor ID identifies a whole mesh across all its triangles.
// Return its one-based index for both edge contact and deep enclosure.
function blockingMesh(surface: string, p: Position, h: Shape, bodyHeight: number) {
  const low = p.y + level,
    high = p.y + bodyHeight - level
  let obstacle = 0
  query(surfaces(surface), around(p, h, low, high), (t) => {
    if (t.face.driveThrough || t.oneWay || (t.ny >= slope && p.y >= height(t, p) - level)) return
    if (t.ny >= slope && t.ny < 1 - epsilon && !intersects(t, p, h)) return
    const points = slice(t, low, high)
    if (!points.length) return
    const touches =
      typeof h === 'number' ? inCircle(points, p, Math.max(0, h - level)) : !!contact(points, p, h, epsilon)
    if (touches) obstacle = -t.floor
    return touches
  })
  return obstacle || enclosingMesh(surface, p)
}

export function meshClear(surface: string, p: Position, h: Shape, bodyHeight: number) {
  return blockingMesh(surface, p, h, bodyHeight) === 0
}

// Reserve IDs 1 through blocks.length for ordinary blocks in mixed maps.
export function meshObstacle(map: Layout, p: Position, h: Shape, bodyHeight: number) {
  if (!map.surface) return 0
  const mesh = blockingMesh(map.surface, p, h, bodyHeight)
  return mesh ? map.blocks.length + mesh : 0
}

export function meshCeiling(surface: string, p: Position, h: Outline, rise: number) {
  const top = p.y + h.h
  let limit = top + rise
  query(surfaces(surface), around(p, h, top - level, limit), (t) => {
    // Include the bottom edges of vertical curtain walls. An open-bottom
    // bridge can have no downward face where the turret reaches its lip.
    if (t.face.driveThrough || t.ny > epsilon || t.y0 > limit) return
    if (!contact([t.a, t.b, t.c], p, h, epsilon)) return
    let y = t.y0
    if (t.y0 !== t.y1) {
      // A tilted underside touches the nearest tread corner first.
      const across = p.x * h.x + p.z * h.z,
        along = p.z * h.x - p.x * h.z
      let points = clip([t.a, t.b, t.c], h.x, 0, h.z, across - h.r)
      points = clip(points, -h.x, 0, -h.z, -across - h.r)
      points = clip(points, -h.z, 0, h.x, along - h.length)
      points = clip(points, h.z, 0, -h.x, -along - h.length)
      y = Infinity
      for (const v of points) y = Math.min(y, v[1])
    }
    if (y >= top - level && y < limit) limit = Math.max(top, y)
  })
  return limit - top
}

// A diagonal substep can enter a pyramid on one face and end on its
// neighbor. In that case resolve against the first contour crossed so
// the tank can keep gliding along the base and around the corner.
function stopClimb(
  surface: string,
  p: Motion,
  h: Outline,
  origin: Position,
  plane: Triangle,
  minUp: number,
  lift = 0,
) {
  const y = origin.y + lift
  if (projected(plane, origin.x, origin.z) > y + epsilon) {
    let first = 1
    query(surfaces(surface), around(p, h, y - epsilon, y + epsilon), (t) => {
      if (t.face.driveThrough || t.ny < slope || t.ny >= minUp || p.passingFloor?.includes(t.floor)) return
      const a = projected(t, origin.x, origin.z)
      const b = projected(t, p.x, p.z)
      if (a > y + epsilon || b <= y + epsilon) return
      const k = Math.max(0, (y - a) / (b - a))
      if (k < first && contains(t, origin.x + k * (p.x - origin.x), y, origin.z + k * (p.z - origin.z))) {
        first = k
        plane = t
      }
    })
  }
  stopAscent(p, origin, plane, projected(plane, p.x, p.z) - y)
}

// Snap only to an adjoining inclined face. A flat overpass above a
// tunnel must never teleport a driver onto its roof.
function climb(surface: string, p: Motion, h: Outline, origin: Position, minUp: number) {
  const run = Math.hypot(p.x - origin.x, p.z - origin.z)
  let target = -Infinity
  let plane: Triangle | undefined
  query(surfaces(surface), around(p, h, origin.y - 0.8, origin.y + 0.8), (t) => {
    if (t.face.driveThrough || t.ny < slope || t.ny > 1 - epsilon) return
    if (!intersects(t, p, h)) return
    const next = height(t, p)
    if (Math.abs(next - origin.y) > Math.min(0.8, run / t.ny + 0.025)) return
    if (next > target || (next === target && plane && t.ny > plane.ny)) {
      target = next
      plane = t
    }
  })
  if (!plane) return
  if (plane.ny < minUp && target > origin.y + 1e-8) stopClimb(surface, p, h, origin, plane, minUp)
  else p.y = target
}

export function slideMesh(
  surface: string,
  body: Motion,
  h: Outline,
  origin: Position | undefined,
  minUp: number,
  lift: number,
) {
  if (origin && body.grounded) climb(surface, body, h, origin, minUp)
  const low = body.y + level,
    high = body.y + h.h - level
  let landing: Triangle | undefined
  let depth = 0,
    nx = 0,
    nz = 0
  query(surfaces(surface), around(body, h, low, high), (t) => {
    if (t.face.driveThrough || t.oneWay || body.passingFloor?.includes(t.floor)) return
    const atToe =
      origin &&
      body.grounded &&
      t.ny >= slope &&
      t.ny < minUp &&
      Math.abs(origin.y - t.y0) < epsilon &&
      Math.abs(body.y - t.y0) < epsilon
    if (!atToe && t.ny >= slope && body.y >= height(t, body) - level) return
    if (!atToe && t.ny >= slope && t.ny < 1 - epsilon && !intersects(t, body, h)) return
    // Landing from above belongs to the center contact just like a
    // grounded climb. A wall response here shoves a moving tank back by
    // half its length as its horizontal path intersects a steep face.
    if (origin && !body.grounded && t.ny >= slope && t.ny < minUp && origin.y + lift >= t.y0 - epsilon) {
      const y = height(t, body)
      if (y > origin.y + lift + epsilon && (!landing || y > height(landing, body))) landing = t
      return
    }
    const points = slice(t, atToe ? t.y0 : low, high)
    if (!points.length) return
    const hit = contact(points, body, h, epsilon)
    if (!hit) return
    const penetration = atToe ? treadDepth(body, origin, hit) : hit.depth + 0.00001
    if (penetration <= depth) return
    depth = penetration
    nx = hit.nx
    nz = hit.nz
  })
  if (origin && landing) {
    stopClimb(surface, body, h, origin, landing, minUp, lift)
    return true
  }
  if (depth <= 0) return false
  body.x += nx * depth
  body.z += nz * depth
  const closing = Math.min(0, body.vx * nx + body.vz * nz)
  body.vx -= closing * nx
  body.vz -= closing * nz
  return true
}
