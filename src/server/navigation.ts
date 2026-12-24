import type { Layout, Block } from '../shared/content.js'
import { minDriveNormal, rampUp } from '../shared/slopes.js'
import {
  blockTop,
  cast,
  clamp,
  clear,
  dist,
  footprint,
  local,
  support,
  travelGate,
  world,
} from '../shared/geometry.js'
import type { Position, XZ } from '../shared/types.js'
type GroundPoint = XZ & { y?: number }
export interface Hazard extends XZ {
  radius: number
  weight: number
}
// Smoothing must not undo a detour around a defended lane. A driver
// already inside one is always allowed to drive directly out.
export function exposed(a: XZ, b: XZ, risks: readonly Hazard[]) {
  const dx = b.x - a.x,
    dz = b.z - a.z
  for (const h of risks) {
    const t = clamp(((h.x - a.x) * dx + (h.z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1)
    if (t > 0 && t < 1 && (a.x + t * dx - h.x) ** 2 + (a.z + t * dz - h.z) ** 2 < (h.radius * 0.8) ** 2)
      return true
  }
  return false
}

function costAt(p: XZ, hazards: readonly Hazard[]) {
  let cost = 1
  for (const h of hazards) {
    const d = (h.x - p.x) ** 2 + (h.z - p.z) ** 2
    if (d < h.radius * h.radius) cost += h.weight * (1 - d / (h.radius * h.radius))
  }
  return cost
}
// A shared walking grid is built once per arena. Smoothing against actual
// collision geometry keeps diagonal routes out of corners.
class Grid {
  private points: Position[] = []
  private edges: number[][] = []
  private open: boolean[] = []
  private nx: number
  private nz: number
  private cost: Float32Array
  private prev: Int32Array
  private heap: number[] = []
  private score: number[] = []
  private upper: number[] = []
  private ramps: Block[] = []
  // Rooms share geometry but can change the climb limit independently.
  private rampNodes = new Map<number, number>()
  private supportMap: Layout
  // Clip static queries while building the graph. The local lists include
  // every solid or gate that can be touched by a one-cell diagonal.
  private cells = new Map<number, Layout>()
  region(p: XZ) {
    const x = Math.floor(p.x / 48),
      z = Math.floor(p.z / 48),
      key = 32 * z + x
    let region = this.cells.get(key)
    if (!region) {
      const dx = x * 48 + 24,
        dz = z * 48 + 24
      const near = (a: number, b: number, r: number) => Math.abs(a - dx) < 42 + r && Math.abs(b - dz) < 42 + r
      const blocks = this.map.blocks.filter((b) => near(...b.at, 0.5 * Math.hypot(...b.size)))
      const gates = this.map.gates.filter((pair) => pair.some((g) => near(...g.at, g.halfWidth ?? 4)))
      region = { ...this.map, blocks, gates }
      this.cells.set(key, region)
    }
    return region
  }
  private add(p: Position, open: boolean) {
    this.edges.push([])
    this.open.push(open)
    return this.points.push(p) - 1
  }
  private connect(i: number, j: number) {
    this.edges[i].push(j)
    this.edges[j].push(i)
  }
  constructor(private readonly map: Layout) {
    const stride = clamp(Math.max(...map.size) / 76, 2.9, 7)
    const nx = (this.nx = Math.ceil(map.size[0] / stride)),
      nz = (this.nz = Math.ceil(map.size[1] / stride))
    const levels = new Set(map.basePlatforms?.map((b) => b.floor).filter((f) => f > 0))
    this.supportMap = { ...map, blocks: map.blocks.filter((b) => levels.has(b.floor + b.height)) }
    for (let z = 0; z < nz; z++)
      for (let x = 0; x < nx; x++) {
        const p = { x: ((x + 0.5) / nx - 0.5) * map.size[0], z: ((z + 0.5) / nz - 0.5) * map.size[1], y: 0 }
        this.add(p, clear(this.region(p), p, 1.93, 2.3))
      }
    for (let i = 0; i < nx * nz; i++) {
      if (!this.open[i]) continue
      for (const j of [i + 1, i + nx - 1, i + nx, i + nx + 1]) {
        const a = this.points[i],
          b = this.points[j]
        if (!this.open[j] || dist(a, b) > stride * 1.42 || !this.direct(a, b)) continue
        this.connect(i, j)
      }
    }
    // Sparsely sample raised deck surfaces, leaving the ground graph intact
    // below them. Shafts, holes, and walls must break a smoothing shortcut.
    for (const y of levels) this.deck(y)
    if (map.surface === 'apocalypse' && levels.has(30)) this.rooftops()
    if (levels.size)
      for (const b of map.blocks)
        if (b.kind === 'ramp' && levels.has(b.floor + b.height) && (b.floor === 0 || levels.has(b.floor)))
          this.link(b)
    this.cost = new Float32Array(this.points.length)
    this.prev = new Int32Array(this.points.length)
    this.cells.clear()
  }
  // Sample the actual mesh, including the exposed bridges between roofs.
  // Ground and roof cells can share X/Z while remaining different nodes.
  private rooftops() {
    const locations = new Map<number, number>()
    const step = 4
    for (let iz = -100; iz <= 100; iz++)
      for (let ix = -100; ix <= 100; ix++) {
        const p = { x: ix * step, y: 30, z: iz * step }
        if (Math.abs(support(this.map, p) - p.y) > 0.01 || !clear(this.map, p, 1.96, 2.3)) continue
        const k = iz * 512 + ix
        const id = this.add(p, true)
        this.upper.push(id)
        locations.set(k, id)
        for (const n of [-513, -512, -511, -1]) {
          const j = locations.get(k + n)
          if (j !== undefined && this.direct(p, this.points[j])) this.connect(id, j)
        }
      }
    // Each factory has a 13 m ledge within two ordinary jumps of the
    // ground. Link verified launch and landing points in both directions.
    for (const side of [-1, 1]) {
      const point = (x: number, y: number, z: number) => ({ x: side * x, y, z: side * z })
      for (const z of [-170, -225]) {
        const ground = point(255, 0, z),
          ledge = point(285, 13, z),
          roof = point(304, 30, z)
        const a = this.near(ground),
          b = this.near(roof)
        if (a < 0 || b < 0 || !this.direct(ground, this.points[a]) || !this.direct(roof, this.points[b]))
          continue
        const lo = this.add(ground, true),
          mid = this.add(ledge, true),
          hi = this.add(roof, true)
        this.upper.push(mid, hi)
        this.connect(a, lo)
        this.connect(lo, mid)
        this.connect(mid, hi)
        this.connect(hi, b)
      }
      // A driver can drop off the near lip towards midfield, but a
      // single jump from the ground cannot reach the 30 m flag deck.
      const lip = this.near(point(74, 30, 0)),
        land = this.near(point(10, 0, 0))
      if (lip >= 0 && land >= 0) this.edges[lip].push(land)
    }
  }
  private deck(y: number) {
    const step = 4.75
    const locations = new Map<number, number>()
    for (const b of this.supportMap.blocks) {
      if (b.floor + b.height !== y || b.kind === 'ramp') continue
      const r = Math.hypot(...b.size) * 0.5
      for (let iz = Math.ceil((b.at[1] - r) / step); iz * step <= b.at[1] + r; iz++)
        for (let ix = Math.ceil((b.at[0] - r) / step); ix * step <= b.at[0] + r; ix++) {
          const k = iz * 512 + ix
          if (locations.has(k)) continue
          const p = { x: ix * step, z: iz * step, y }
          if (footprint(p, b) > 0 || !clear(this.region(p), p, 1.96, 2.3)) continue
          const id = this.add(p, true)
          this.upper.push(id)
          locations.set(k, id)
          for (const n of [-513, -512, -511, -1, 1, 511, 512, 513]) {
            const j = locations.get(k + n)
            if (j !== undefined && this.direct(p, this.points[j])) this.connect(id, j)
          }
        }
    }
  }
  private link(b: Block) {
    const from = { ...world(0, b.size[1] / 2 + 4, b), y: b.floor }
    const to = { ...world(0, -b.size[1] / 2 - 4, b), y: b.floor + b.height }
    if (
      !clear(this.map, from, 1.85, 2.3) ||
      !clear(this.map, to, 1.85, 2.3) ||
      support(this.map, to) !== to.y
    )
      return
    const start = this.near(from),
      end = this.near(to)
    if (start < 0 || end < 0 || !this.direct(from, this.points[start]) || !this.direct(to, this.points[end]))
      return
    this.ramps.push(b)
    let prev = start
    const steps = Math.ceil(b.size[1] / 9)
    const up = rampUp(b)
    for (let k = 0; k <= steps; k++) {
      const ratio = k / steps
      const p =
        k === 0
          ? from
          : k === steps
            ? to
            : { ...world(0, (0.5 - ratio) * b.size[1], b), y: b.floor + ratio * b.height }
      const index = this.add(p, true)
      if (k > 0) this.rampNodes.set(index, up)
      this.upper.push(index)
      this.connect(prev, index)
      prev = index
    }
    this.connect(prev, end)
  }
  direct(a: GroundPoint, b: GroundPoint, maxSlope?: number) {
    const y = this.upper.length ? (a.y ?? 0) : 0
    const end = this.upper.length ? (b.y ?? y) : 0
    if (Math.abs(y - end) > 0.15) {
      const minUp = minDriveNormal(maxSlope)
      for (const ramp of this.ramps) {
        if (end > y && rampUp(ramp) < minUp) continue
        const on = (p: XZ, height: number) => {
          const q = local(p, ramp)
          return (
            Math.abs(q.x) <= ramp.size[0] * 0.5 - 1.5 &&
            Math.abs(q.z) <= ramp.size[1] * 0.5 + 5 &&
            Math.abs(blockTop(ramp, q.z) - height) < 0.35
          )
        }
        if (on(a, y) && on(b, end)) return true
      }
      return false
    }
    const from = { x: a.x, z: a.z, y: y + 1.68 },
      to = { x: b.x, z: b.z, y: y + 1.68 }
    const d = dist(a, b),
      area = d < 15 ? this.region(a) : this.map
    if (cast(area, from, to, 1.62) || travelGate(area, from, to, 1.45)) return false
    if (y > 0) {
      const count = Math.ceil(d / 2.5)
      for (let k = 1; k <= count; k++) {
        const p = { x: a.x + ((b.x - a.x) * k) / count, z: a.z + ((b.z - a.z) * k) / count, y }
        if (Math.abs(support(this.supportMap, p) - y) > 0.12) return false
      }
    }
    return true
  }
  private near(p: GroundPoint) {
    if (this.upper.length && p.y !== undefined && p.y > 0.15) {
      let best = -1,
        score = Infinity
      for (const i of this.upper) {
        const a = this.points[i],
          dx = p.x - a.x,
          dz = p.z - a.z,
          dy = p.y - a.y
        const d = dx * dx + dz * dz + 9 * dy * dy
        if (d < score && Math.abs(dy) < 5) {
          best = i
          score = d
        }
      }
      if (best >= 0 && score < 48 * 48) return best
    }
    const cx = Math.max(0, Math.min(this.nx - 1, Math.floor((p.x / this.map.size[0] + 0.5) * this.nx)))
    const cz = Math.max(0, Math.min(this.nz - 1, Math.floor((p.z / this.map.size[1] + 0.5) * this.nz)))
    let d = Infinity,
      idx = -1
    for (let ring = 0; ring < 9; ring++) {
      for (let z = Math.max(cz - ring, 0); z <= Math.min(cz + ring, this.nz - 1); z++) {
        for (let x = Math.max(cx - ring, 0); x <= Math.min(cx + ring, this.nx - 1); x++) {
          if (Math.max(Math.abs(z - cz), Math.abs(x - cx)) !== ring) continue
          const i = z * this.nx + x
          if (!this.open[i]) continue
          const t = this.points[i],
            r = dist(p, t)
          if (r < d) {
            idx = i
            d = r
          }
        }
      }
      if (idx >= 0 && ring >= 1) return idx
    }
    return idx
  }
  route(start: XZ, end: XZ, maxSlope?: number, hazards: readonly Hazard[] = []) {
    if (!exposed(start, end, hazards) && this.direct(start, end, maxSlope)) return []
    const minUp = minDriveNormal(maxSlope)
    const src = this.near(start),
      dest = this.near(end)
    if (src < 0 || dest < 0) return []
    // A* with a slight goal bias. The ordered queue keeps searches local
    // when the other side of a single wall can be reached in a few turns.
    const { prev, cost, heap, score } = this
    prev.fill(-1)
    cost.fill(Infinity)
    const goal = this.points[dest]
    heap.length = score.length = 0
    const push = (i: number, f: number) => {
      let k = heap.length
      while (k > 0) {
        const parent = (k - 1) >> 1
        if (score[parent] <= f) break
        heap[k] = heap[parent]
        score[k] = score[parent]
        k = parent
      }
      heap[k] = i
      score[k] = f
    }
    prev[src] = src
    cost[src] = 0
    push(src, 0)
    while (heap.length) {
      const u = heap[0],
        best = score[0]
      if (u === dest) break
      const last = heap.pop()!,
        f = score.pop()!
      if (heap.length) {
        let k = 0
        while (k * 2 + 1 < heap.length) {
          let child = k * 2 + 1
          if (child + 1 < heap.length && score[child + 1] < score[child]) child++
          if (f <= score[child]) break
          heap[k] = heap[child]
          score[k] = score[child]
          k = child
        }
        heap[k] = last
        score[k] = f
      }
      const a = this.points[u]
      if (best > cost[u] + 1.08 * dist(a, goal) + 0.001) continue
      for (const v of this.edges[u]) {
        const b = this.points[v]
        if (b.y > a.y && (this.rampNodes.get(v) ?? 1) < minUp) continue
        const c = cost[u] + dist(a, b) * (hazards.length ? costAt(b, hazards) : 1)
        if (c + 0.001 >= cost[v]) continue
        cost[v] = c
        prev[v] = u
        push(v, c + 1.08 * dist(b, goal))
      }
    }
    const path: Position[] = []
    if (prev[dest] !== -1) for (let v = dest; v !== src; v = prev[v]) path.push(this.points[v])
    return path.reverse()
  }
}
const cache = new WeakMap<Layout['blocks'], Grid>()
// Reuse the walking grid's conservative 18 m overlap for one movement
// tick at a time. Forecasts of projectiles still need the full course.
export function localCourse(map: Layout, p: XZ) {
  return cache.get(map.blocks)?.region(p) ?? map
}
export function navigation(map: Layout) {
  if (!cache.has(map.blocks)) cache.set(map.blocks, new Grid(map))
  return cache.get(map.blocks)!
}
