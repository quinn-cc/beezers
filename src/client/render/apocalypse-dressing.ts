import * as T from 'three'
import { apocalypse, type ApocalypsePoint as Point, type ApocalypseFace } from '../../shared/apocalypse.js'
import { randomSeed, TAU } from '../../shared/geometry.js'
import { meshClear } from '../../shared/mesh-collision.js'
import { material, projected } from './gpu/finishes.js'

type Site = 'brick' | 'iron' | 'stone'
type Random = () => number

// Distances along the foot of a wall, out into the yard, and above the ground.
// A local frame keeps the clusters aligned with the actual sloping and rounded
// foundations, including the two halves of the citadel.
function footing(x: number, z: number, nx: number, nz: number) {
  return (along: number, out: number, height: number): Point => [
    x + nz * along + nx * out,
    height,
    z - nx * along + nz * out,
  ]
}
type Footing = ReturnType<typeof footing>

class Details {
  private positions: number[] = []
  private colors: number[] = []

  triangle(a: Point, b: Point, c: Point, color: T.Color, from = 1, to = 1) {
    this.positions.push(...a, ...b, ...c)
    const { r, g, b: blue } = color
    this.colors.push(
      r * from,
      g * from,
      blue * from,
      r * from,
      g * from,
      blue * from,
      r * to,
      g * to,
      blue * to,
    )
  }

  strip(a: Point, b: Point, c: Point, d: Point, color: T.Color, from = 1, to = 1) {
    this.triangle(a, b, c, color, from, to)
    this.triangle(d, c, b, color, to, from)
  }

  geometry() {
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    geo.computeVertexNormals()
    return geo
  }
  add(root: T.Group, low: boolean, plants: boolean) {
    if (!this.positions.length) return
    const geo = this.geometry()
    const kind = plants ? 'leaves' : 'sandstone'
    if (!low) projected(geo, kind, plants ? 0.44 : 1.2)
    const mesh = new T.Mesh(
      geo,
      low
        ? new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide })
        : material(kind, { side: T.DoubleSide }),
    )
    mesh.name = plants ? 'Apocalypse · scorched bracken' : 'Apocalypse · broken masonry and ironwork'
    mesh.receiveShadow = true
    root.add(mesh)
  }
}

// Mitre the three stepped edges at the corners of each triangular face.
// Moving towards its incentre keeps all three trims the same physical width.
// Only the source triangle is used for physics, silhouettes and ray queries.
export function pyramidTrim(faces: ApocalypseFace[], low: boolean) {
  const trim = new Details()
  const profile = [
    [0.016, 0.087, 0xd3a567],
    [0.028, 0.123, 0xe8c584],
    [0.054, 0.123, 0x99664e],
    [0.071, 0.04, 0x52373c],
    [0.084, 0.04, 0x553942],
    [0.094, 0.008, 0x241e29],
  ] as const
  for (const { vertices, normal } of faces) {
    const points = vertices.map((v) => new T.Vector3(...v))
    const edges = points.map((_, i) => points[(i + 1) % 3].distanceTo(points[(i + 2) % 3]))
    const center = new T.Vector3()
    for (let i = 0; i < 3; i++) center.addScaledVector(points[i], edges[i])
    center.divideScalar(edges[0] + edges[1] + edges[2])
    const n = new T.Vector3(...normal)
    let outer = vertices
    for (const [t, height, color] of profile) {
      const inner = points.map((p) => p.clone().lerp(center, t).addScaledVector(n, height).toArray())
      for (let i = 0; i < 3; i++) {
        const j = (i + 1) % 3
        trim.strip(outer[i], outer[j], inner[i], inner[j], new T.Color(color))
      }
      outer = inner
    }
  }
  const geometry = trim.geometry()
  if (!low) projected(geometry, 'bronze', 2.7)
  const mesh = new T.Mesh(
    geometry,
    low ? new T.MeshLambertMaterial({ vertexColors: true }) : material('bronze'),
  )
  mesh.name = 'Apocalypse · bevelled pyramid ribs'
  mesh.receiveShadow = true
  return mesh
}

class Foliage extends Details {
  patch(at: Footing, random: Random, low: boolean) {
    const grass = new T.Color()
    for (let i = 0; i < (low ? 2 : 5); i++) {
      const x = (random() - 0.5) * 4.5
      const z = 0.22 + random() * 0.88
      const height = (0.27 + 0.39 * random()) * (1 - 0.23 * Math.abs(x))
      grass.setHex(random() < 0.21 ? 0xa26c53 : random() < 0.5 ? 0x614554 : 0x987350)
      for (let j = 0; j < 5; j++) {
        const angle = TAU * (0.2 * j + random() * 0.09)
        const u = Math.cos(angle),
          v = Math.sin(angle)
        const w = height * (0.055 + 0.065 * random())
        const r = height * (0.25 + 0.55 * random())
        this.triangle(
          at(x + v * w, z - u * w, -0.02),
          at(x - v * w, z + u * w, -0.02),
          at(x + u * r, z + v * r, height * (0.58 + random() * 0.42)),
          grass,
          0.27,
        )
      }
    }
  }

  // Paired, tapering leaflets follow a bowed central rib. A fan can be
  // seen edge-on as well as from the high catwalks above the workshops.
  bracken(at: Footing, random: Random, low: boolean) {
    const x = (random() - 0.5) * 2.8
    const z = 0.64 + random() * 0.54
    const size = 0.64 + random() * 0.35
    const angle = TAU * random()
    const fern = random() < 0.59
    const color = new T.Color()
    const stem = new T.Color(0x946349)
    for (let j = 0; j < (low ? 4 : 7); j++) {
      const yaw = angle + j * 2.4 + random() * 0.28
      const u = Math.cos(yaw),
        v = Math.sin(yaw)
      const reach = size * (0.31 + random() * 0.68)
      const height = 0.9 * size - 0.46 * reach
      const point = (t: number, across: number, dip = 0) =>
        at(
          x + u * reach * t + v * across,
          z + v * reach * t - u * across,
          height * t * (2.36 - 1.55 * t) - dip - 0.012,
        )
      color.setHex(random() < 0.4 ? 0x8b4a35 : 0x885644)
      if (!fern || low) {
        const crease = point(0.55, 0)
        for (const side of [-1, 1]) {
          const wing = point(0.48, side * size * 0.106, 0.049)
          this.triangle(point(0, 0), wing, crease, color, 0.44, 0.97)
          this.triangle(crease, wing, point(1, 0), color, 0.84, 1.28)
        }
        continue
      }
      for (let i = 0; i < 4; i++) {
        const t = i * 0.25,
          w = 0.013 * size
        this.strip(
          point(t, -w),
          point(t, w),
          point(t + 0.25, -w),
          point(t + 0.25, w),
          stem,
          0.35 + t * 0.5,
          0.48 + t * 0.5,
        )
        for (const side of [-1, 1]) {
          const spread = 0.16 * size * (1 - t * 0.84)
          const root = point(t, w * side)
          const end = point(t + 0.25, w * side)
          this.triangle(
            root,
            end,
            point(t + 0.29, spread * side, spread * 0.39),
            color,
            0.48 + t * 0.65,
            0.86 + t * 0.64,
          )
        }
      }
    }
  }
}

class Ruins extends Details {
  rubble(at: Footing, random: Random, site: Site, low: boolean) {
    const clay = site === 'brick'
    const shades = clay ? [0xa4716c, 0x825059, 0x69424b, 0xb39885] : [0x88778a, 0x99939e, 0x5e5863, 0xa89a92]
    const color = new T.Color()
    for (let i = 0; i < (low ? 2 : 7); i++) {
      const small = i >= 3
      const x = (random() - 0.5) * (small ? 6.8 : 3.2)
      const z = 0.5 + random() * (small ? 2.8 : 1.05)
      const yaw = (random() - 0.5) * (small ? 3.6 : 1.5)
      const c = Math.cos(yaw),
        s = Math.sin(yaw)
      const length = (small ? 0.17 : 0.48) * (0.7 + random() * 0.92)
      const width = length * (0.38 + random() * 0.32)
      const height = length * (0.32 + random() * 0.4)
      const point = (along: number, out: number, y: number) =>
        at(x + c * along * length + s * out * width, z + c * out * width - s * along * length, y)
      const rim = [
        [-1, -1],
        [0.5 + random() * 0.5, -1],
        [1, 0],
        [0.82, 1],
        [-0.85, 0.47 + random() * 0.53],
      ]
      const top = rim.map(([a, b]) => point(a, b, height * (0.69 + random() * 0.37)))
      const base = rim.map(([a, b]) => point(a * 1.12, b * 1.12, -0.026))
      color.setHex(shades[Math.floor(random() * shades.length)])
      for (let k = 0; k < rim.length; k++) {
        const next = (k + 1) % rim.length
        this.strip(base[k], base[next], top[k], top[next], color, 0.25, 0.68)
      }
      // A fractured top, sometimes with fresh stone on the broken end.
      for (let k = 1; k < top.length - 1; k++) {
        if (k === 3 && random() < 0.36) color.setHex(0xc0ae97)
        this.triangle(top[0], top[k + 1], top[k], color, 1.13, 0.86)
      }
    }
  }

  // A half-buried flanged pipe. The inner lip recedes into a dark opening
  // and the opposite end breaks off at a different depth on every rib.
  pipe(at: Footing, random: Random, low: boolean) {
    const direction = random() < 0.5 ? -1 : 1
    const size = 0.18 + random() * 0.128
    const length = 1.2 + random() * 1.34
    const slope = (random() - 0.5) * 0.32
    const steps = low ? 5 : 8
    const rust = new T.Color(0x8a5136),
      lip = new T.Color(0xb87950),
      dark = new T.Color(0x42352b)
    const ring = (i: number, along: number, radius: number) => {
      const a = (i * Math.PI) / steps
      return at(
        direction * (along - length * 0.5),
        0.92 + along * slope + Math.cos(a) * radius * size,
        Math.sin(a) * radius * size - 0.017,
      )
    }
    const edge = Array.from({ length: steps + 1 }, () => length - 0.19 * random())
    for (let i = 0; i < steps; i++) {
      const j = i + 1
      this.strip(ring(i, 0, 1.22), ring(j, 0, 1.22), ring(i, 0.1, 1.22), ring(j, 0.1, 1.22), rust)
      this.strip(ring(i, 0.1, 1.22), ring(j, 0.1, 1.22), ring(i, 0.12, 1), ring(j, 0.12, 1), lip)
      this.strip(ring(i, 0.12, 1), ring(j, 0.12, 1), ring(i, edge[i], 1), ring(j, edge[j], 1), rust, 1, 0.66)
      this.strip(ring(i, 0, 1.22), ring(j, 0, 1.22), ring(i, 0, 0.78), ring(j, 0, 0.78), lip, 0.56, 1.16)
      this.strip(
        ring(i, 0, 0.78),
        ring(j, 0, 0.78),
        ring(i, 0.23, 0.78),
        ring(j, 0.23, 0.78),
        dark,
        0.82,
        0.12,
      )
      this.triangle(ring(i, 0.23, 0.78), ring(j, 0.23, 0.78), ring(0, 0.23, 0), dark, 0.12, 0.05)
    }
  }

  // Inlay the remnants of a painted hazard stripe in the paving itself,
  // leaving channels of exposed ground along the jagged fractures. No
  // decal planes on top of the slab or competing depth writes.
  sill(at: Footing, random: Random) {
    const concrete = new T.Color(0x807d68),
      paint = new T.Color(0xc39954)
    const dark = new T.Color(0x514e42)
    const depth = 0.54 + random() * 0.35
    const step = 0.39 + random() * 0.21
    const rise = 0.045 + random() * 0.043
    const edge = (i: number) => {
      const x = (i - 4) * step
      const chip = random() * 0.1
      return [
        at(x, 0.29, rise),
        at(x + 0.09, 0.29 + depth * 0.36, rise),
        at(x + 0.32, 0.29 + depth * 0.75 - chip, rise),
        at(x + 0.43, 0.29 + depth + random() * 0.12, rise - chip * 0.19),
      ]
    }
    const side = (l: Point, r: Point) =>
      this.strip([l[0], -0.02, l[2]], [r[0], -0.02, r[2]], l, r, concrete, 0.22, 0.54)
    let start = edge(0)
    for (let i = 0; i < 8; i++) {
      const end = edge(i + 1)
      const band = i % 2 ? paint : dark
      const broken = i === 2 || i === 5
      for (let j = 0; j < 3; j++) {
        if (i % 3 === 0) side(start[j], start[j + 1])
        if (broken || i === 7) side(end[j], end[j + 1])
        this.strip(
          start[j],
          end[j],
          start[j + 1],
          end[j + 1],
          j === 1 && random() < 0.86 ? band : concrete,
          0.69,
          0.96,
        )
      }
      side(start[3], end[3])
      side(start[0], end[0])
      start = end
      if (broken) {
        const origin = at(0, 0, 0)
        start = end.map(([x, y, z]) => {
          const delta = at(0.05 + random() * 0.085, 0, 0)
          return [x + delta[0] - origin[0], y, z + delta[2] - origin[2]]
        })
      }
    }
  }
}

function sites(place: (at: Footing, site: Site, seed: number) => void) {
  const seen = new Set<string>()
  for (const mesh of apocalypse().meshes) {
    const brick = mesh.kind === 'box' || mesh.group === 'all/HOJ'
    const pyramid = mesh.kind === 'pyramid'
    const cage = mesh.group === 'all/cage'
    const foot = mesh.group.endsWith('/base_pin')
    const iron = ['all/tower', 'all/satellites', 'all/ricobox', 'all/BaseRico'].includes(mesh.group)
    if (!(brick || pyramid || cage || foot || iron)) continue
    for (const face of mesh.faces) {
      const [nx, ny, nz] = face.normal
      if (Math.abs(ny) > 0.8 || face.material === 'invisible') continue
      const floor = face.vertices.filter((p) => Math.abs(p[1]) < 0.01)
      if (floor.length !== 2) continue
      const [[x, , z], [x2, , z2]] = floor
      const length = Math.hypot(x2 - x, z2 - z)
      if (length < (foot ? 3 : cage ? 6 : 10)) continue
      // Several pyramids are present twice in the source map.
      const key = [x + x2, z + z2].map((n) => Math.round(n * 100)).join('/')
      if (seen.has(key)) continue
      seen.add(key)
      const seed = Math.imul(Math.round((x + x2) * 100), 9277) ^ Math.imul(Math.round((z + z2) * 100), 6571)
      const random = randomSeed(seed)
      if (random() > (foot ? 0.63 : cage ? 0.65 : pyramid ? 0.51 : iron ? 0.65 : 0.95)) continue
      const n = Math.hypot(nx, nz)
      const count = length > 29 ? 2 : 1
      for (let k = 0; k < count; k++) {
        const f = (k + 0.25 + random() * 0.5) / count
        const at = footing(x + (x2 - x) * f, z + (z2 - z) * f, nx / n, nz / n)
        const [px, , pz] = at(0, 1.08, 0)
        // Adjacent solids can enclose an outward face on the same level.
        if (!meshClear('apocalypse', { x: px, y: 0, z: pz }, 0.68, 0.7)) continue
        place(at, brick ? 'brick' : iron || cage ? 'iron' : 'stone', seed ^ Math.imul(k, 0x9e3779b9))
      }
    }
  }
}

export function dressApocalypse(root: T.Group, low: boolean) {
  // Four culling regions, two opaque draws each. Nothing here is added
  // to the source meshes, world state, collision tree or radar.
  const areas = Array.from({ length: 4 }, () => ({ greens: new Foliage(), ruins: new Ruins() }))
  sites((at, site, seed) => {
    const [x, , z] = at(0, 0, 0)
    const { greens, ruins } = areas[Number(x > 0) + 2 * Number(z > 0)]
    const choice = randomSeed(seed ^ 12513433)
    const pick = choice()
    const detail = randomSeed(seed ^ 305541)
    const pipe = site === 'iron' && pick < 0.14
    const sill = site !== 'stone' && pick > 0.9
    if (pipe) ruins.pipe(at, detail, low)
    else if (sill) ruins.sill(at, detail)
    else ruins.rubble(at, detail, site, low)
    // Let blades spring up around the lip instead of growing through metal.
    const margin = pipe ? 1.45 : sill ? 1.22 : 0
    const soil: Footing = (u, v, h) => at(u, v + margin, h)
    greens.patch(soil, randomSeed(seed ^ 779), low)
    if (choice() < 0.29) greens.bracken(soil, randomSeed(seed ^ 37031), low)
  })
  for (const { greens, ruins } of areas) {
    greens.add(root, low, true)
    ruins.add(root, low, false)
  }
}

// Recover the two horizontal edges of each pier panel. The imported pillars
// include triangulated, tapered panels as well as rectangular stone blocks.
// Work on fresh arrays so the order of the original collision faces is fixed.
export function pierPanels(
  draw: (at: Footing, width: number, height: number, pin: boolean, group: string) => void,
) {
  for (const mesh of apocalypse().meshes) {
    const pin = mesh.group.endsWith('/base_pin')
    if (!pin && !['all/HOJ', 'all/tower', 'all/cage', 'all/extracts'].includes(mesh.group)) continue
    for (const face of mesh.faces) {
      const [nx, ny, nz] = face.normal
      if (Math.abs(ny) > 0.4 || face.shootThrough || (face.driveThrough && !pin)) continue
      const bottom = Math.min(...face.vertices.map((v) => v[1]))
      const top = Math.max(...face.vertices.map((v) => v[1]))
      const h = top - bottom
      if (h < 6 || (pin && h > 10)) continue
      const lower = face.vertices.filter((v) => v[1] === bottom)
      if (lower.length !== 2) continue
      const upper = face.vertices.filter((v) => v[1] === top)
      if (upper.length === 1) {
        const adjacent = mesh.faces.find(
          (f) =>
            f !== face &&
            f.vertices.includes(upper[0]) &&
            f.vertices.some((v) => lower.includes(v)) &&
            f.normal[0] * nx + f.normal[2] * nz > 0.86,
        )
        const other = adjacent?.vertices.find((v) => v[1] === top && v !== upper[0])
        if (other) upper.push(other)
      }
      if (upper.length !== 2) continue
      const along = (a: Point, b: Point) => (a[0] - b[0]) * nz - (a[2] - b[2]) * nx
      const [a, b] = lower.sort(along),
        [c, d] = upper.sort(along)
      const width = Math.min(along(b, a), along(d, c))
      if (width < (pin ? 1.2 : 4.5)) continue
      const at: Footing = (u, depth, y) => {
        const v = y / h
        const point = (i: 0 | 2) => (a[i] * (1 - u) + b[i] * u) * (1 - v) + (c[i] * (1 - u) + d[i] * u) * v
        return [point(0) + nx * depth, bottom + y, point(2) + nz * depth]
      }
      draw(at, width, h, pin, mesh.group)
    }
  }
}

// Shallow relief stays entirely inside each panel's outline. In particular
// there are no new ledges, arch spans across openings, or shadow casters.
export function sculptPiers(root: T.Group, low: boolean) {
  const stone = new Details(),
    inlay = new Details()
  const limestone = new T.Color(0xb2a29b),
    basalt = new T.Color(0x635863)
  const bronze = new T.Color(0xc28d53),
    ember = new T.Color(0xf77737)
  pierPanels((at, w, h, pin) => {
    const trim = (y: number, span: number) => {
      const row = (a: number, b: number, front: number, back: number, color: T.Color) =>
        stone.strip(at(0, front, a), at(1, front, a), at(0, back, b), at(1, back, b), color)
      row(y, y + span * 0.25, 0.012, 0.14, basalt)
      row(y + span * 0.25, y + span * 0.78, 0.14, 0.14, limestone)
      row(y + span * 0.78, y + span, 0.14, 0.012, bronze)
    }
    const band = pin ? 0.48 : 0.68
    trim(0.08, band)
    trim(h - 0.08 - band, band)
    const lo = 0.08 + band,
      hi = h - lo
    // Bevels run up the jambs, ending flush with the projecting string courses.
    const columns = pin ? 1 : Math.max(1, Math.round(w / 7.5))
    const radius = Math.min(0.085, 0.25 / w)
    for (let i = 0; i <= columns; i++) {
      const u = radius + (i / columns) * (1 - 2 * radius)
      const rib = (a: number, b: number, depthA: number, depthB: number, color: T.Color) =>
        stone.strip(at(a, depthA, lo), at(b, depthB, lo), at(a, depthA, hi), at(b, depthB, hi), color)
      rib(u - radius, u, 0.01, 0.16, limestone)
      rib(u, u + radius, 0.16, 0.01, basalt)
    }
    if (!pin) return
    // Recessed blind lancets on the eight sloping base plinths.
    const foot = lo + 0.41,
      point = hi - 0.3,
      spring = point - 2.4
    const segments = low ? 3 : 7
    for (const sign of [-1, 1]) {
      const edge = (i: number, inner: boolean) => {
        const t = Math.max(0, i / segments)
        const x = 0.5 + sign * (inner ? 0.23 : 0.3) * (1 - t * t)
        const y = i < 0 ? foot : spring + (point - spring - (inner ? 0.33 : 0)) * t
        return at(x, inner ? 0.067 : 0.12, y)
      }
      for (let i = -1; i < segments; i++)
        stone.strip(
          edge(i, false),
          edge(i, true),
          edge(i + 1, false),
          edge(i + 1, true),
          i % 2 ? bronze : limestone,
        )
    }
    const top = at(0.5, 0.08, spring + 0.87),
      base = at(0.5, 0.08, foot + 0.56)
    const left = at(0.46, 0.08, spring - 0.47),
      right = at(0.54, 0.08, spring - 0.47)
    inlay.triangle(left, base, right, ember, 0.84, 0.41)
    inlay.triangle(left, right, top, ember, 0.89, 1.57)
  })
  const carved = stone.geometry()
  if (!low) projected(carved, 'sandstone')
  const stonework = new T.Mesh(
    carved,
    low
      ? new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide })
      : material('sandstone', { side: T.DoubleSide }),
  )
  stonework.receiveShadow = true
  stonework.name = 'Apocalypse · carved piers'
  const light = new T.Mesh(
    inlay.geometry(),
    new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide }),
  )
  light.name = 'Apocalypse · ember inlay'
  root.add(stonework, light)
}
