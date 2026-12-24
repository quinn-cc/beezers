import { Matrix4, Vector3 } from 'three'
import type { ApocalypsePoint as Point, SurfaceTemplate } from '../../src/shared/apocalypse.js'
import { all, fail, first, flags, label, numbers, placement, point, primitive, type Node } from './format.js'
import { scalar } from './transforms.js'
import type { Surfaces } from './materials.js'
import type { Warn } from './options.js'

export function reversed(t: SurfaceTemplate): SurfaceTemplate {
  return {
    ...t,
    faces: t.faces.map(([v, n, uv, ...attributes]) => [
      v.slice().reverse(),
      n.slice().reverse(),
      uv.slice().reverse(),
      ...attributes,
    ]),
  }
}

function empty(n: Node, definition: string): SurfaceTemplate {
  return { kind: 'mesh', definition, line: n.line, vertices: [], normals: [], inside: [], uv: [], faces: [] }
}
function sideFields(n: Node, sides: string[]) {
  return n.children
    .filter((c) => sides.includes(c.tag) && c.args.length)
    .map((c) => ({ ...c, tag: c.args[0].toLowerCase(), args: c.args.slice(1) }))
}

export function flatSolid(n: Node, definition: string, paints: Surfaces) {
  const p = placement(n)
  const t = primitive(n, definition)
  const fields = n.tag === 'base' ? n.children.filter((c) => c.tag !== 'color') : n.children
  const override = paints.applied('', fields)
  for (const [i, f] of t.faces.entries()) {
    const side = ['bottom', 'y+', 'x+', 'y-', 'x-', 'top'][i]
    const extra = sideFields(n, [side, ...(i > 0 && i < 5 ? ['outside', 'edge'] : [])])
    const part = t.kind === 'box' ? (i === 0 || i === 5 ? 'roof' : 'brick') : f[3]
    f[3] = paints.applied(override || paints.role(part), extra)
    f[5] = label(n, 'phydrv')
    f[4] |= flags({ ...n, children: extra })
  }
  if (t.kind === 'pyramid' && first(n, 'flipz')) {
    for (const v of t.vertices) v[1] = 2 * p.position[1] + p.size[1] - v[1]
    return reversed(t)
  }
  return t
}

export function tetra(n: Node, definition: string, paints: Surfaces, warn: Warn) {
  const t = empty(n, definition)
  const nodes = all(n, 'vertex')
  if (nodes.length !== 4) fail(n, 'tetra needs four vertices')
  t.vertices = nodes.map(point)
  const mid = new Vector3()
  for (const p of t.vertices) mid.add(new Vector3(...p))
  t.inside = [mid.multiplyScalar(0.25).toArray()]
  const inherited = paints.applied('', n.children.slice(0, n.children.indexOf(nodes[0])))
  for (let i = 0; i < 4; i++) {
    const [a, b, c] = [1, 2, 3].map((j) => (i + j) % 4)
    const start = new Vector3(...t.vertices[a])
    const relative = (k: number) => new Vector3(...t.vertices[k]).sub(start)
    const volume = relative(b).cross(relative(c)).dot(relative(i))
    if (Math.abs(volume) < 1e-8) fail(n, 'tetra is flat')
    const attrs = n.children.slice(
      n.children.indexOf(nodes[i]) + 1,
      i === 3 ? undefined : n.children.indexOf(nodes[i + 1]),
    )
    if (attrs.some((c) => c.tag === 'normals' || c.tag === 'texcoords'))
      warn(nodes[i], 'Tetra face normals and texture coordinates are generated.')
    const paint = paints.applied(inherited, attrs) || paints.role('mesh')
    t.faces.push([volume > 0 ? [a, c, b] : [a, b, c], [], [], paint, flags(n), label(n, 'phydrv')])
  }
  return t
}

const tau = 2 * Math.PI
// Convert curved objects into the same finite triangular/quad surface
// representation as an explicit mesh, including open sweeps and hollow arcs.
export function rounded(n: Node, definition: string, paints: Surfaces) {
  const t = empty(n, definition)
  const {
    size: [rx, h, rz],
    position,
    rotation,
  } = placement(n)
  const sphere = n.tag === 'sphere',
    cone = n.tag === 'cone' || n.tag === 'meshpyr'
  const box = n.tag === 'meshbox' || n.tag === 'meshpyr'
  const count = scalar(n, 'divisions', sphere || box ? 4 : 16)
  const angle = scalar(n, 'angle', 360)
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count > (sphere ? 32 : 512) ||
    !angle ||
    Math.abs(angle) > 360 ||
    (Math.abs(angle / count) >= 180 && !sphere)
  )
    fail(n, 'invalid sweep or subdivision count')
  const ratio = scalar(n, 'ratio', 1)
  if (ratio <= 0 || ratio > 1) fail(n, 'invalid arc thickness')
  const axis = new Matrix4().makeRotationY((rotation * Math.PI) / 180)
  const flat = !!first(n, 'flatshading') || box
  const global = paints.applied('', n.children)
  const mask = flags(n),
    driver = label(n, 'phydrv')
  const sides = new Map<string, string>()
  function paint(side: string) {
    let key = sides.get(side)
    if (!key) {
      const role = n.tag === 'meshpyr' ? 'pyramid' : side === 'bottom' || side === 'top' ? 'roof' : 'brick'
      key = paints.applied(global || paints.role(role), sideFields(n, [side]))
      sides.set(side, key)
    }
    return key
  }
  const tex = first(n, 'texsize')
  const [u, v] = tex ? numbers(tex, sphere || cone ? 2 : 4) : sphere ? [-4, -4] : [-8, -8]
  if (!u || !v) fail(n, 'invalid texture scale')
  const turns = Math.abs(angle) / 360
  const repeats = u < 0 ? Math.max(1, Math.round((Math.PI * (rx + rz) * turns) / -u)) : u
  const tall = v < 0 ? ((sphere ? Math.PI : 1) * h) / -v : v
  function vertex(p: Point) {
    return (
      t.vertices.push(
        new Vector3(...p)
          .applyMatrix4(axis)
          .add(new Vector3(...position))
          .toArray(),
      ) - 1
    )
  }
  function add(side: string, ids: number[], uv: [number, number][] = [], normals: Point[] = []) {
    const coords = uv.map(([s, w]) => t.uv.push([s * repeats, w * tall]) - 1)
    const lighting = flat
      ? []
      : normals.map((v) => t.normals.push(new Vector3(...v).transformDirection(axis).toArray()) - 1)
    t.faces.push([ids, lighting, coords, paint(side), mask, driver])
  }
  if (sphere) {
    const hemi = !!(first(n, 'hemi') || first(n, 'hemisphere'))
    // Each successive latitude adds one segment per quadrant. Stitch
    // adjacent rings in angle order, sharing equatorial vertices.
    const rings = new Map<number, number[]>()
    const ring = (row: number) => {
      const old = rings.get(row)
      if (old) return old
      const size = Math.max(1, 4 * (count - Math.abs(row)))
      const latitude = (Math.PI * 0.5 * row) / count
      const points = Array.from({ length: size }, (_, i) => {
        const a = (tau * i) / size,
          b = Math.cos(latitude)
        return vertex([rx * Math.cos(a) * b, h * Math.sin(latitude), -rz * Math.sin(a) * b])
      })
      rings.set(row, points)
      return points
    }
    for (let row = hemi ? 0 : -count; row < count; row++) {
      const south = ring(row),
        north = ring(row + 1)
      const a = south.length === 1 ? 0 : south.length,
        b = north.length === 1 ? 0 : north.length
      let i = 0,
        j = 0
      const uvFor = (along: number, side: number): [number, number] => [
        along,
        0.5 + (0.5 * (row + side)) / count,
      ]
      while (i < a || j < b) {
        const left = south[i % south.length],
          right = north[j % north.length]
        const u0 = a ? i / a : (j + 0.5) / b,
          u1 = b ? j / b : (i + 0.5) / a
        const lower = i < a && (j >= b || (i + 1) * b <= (j + 1) * a)
        const ids = lower ? [left, south[(i + 1) % a], right] : [left, north[(j + 1) % b], right]
        const uv = [uvFor(u0, 0), lower ? uvFor(++i / a, 0) : uvFor(++j / b, 1), uvFor(u1, 1)]
        const normals = ids.map((k) => {
          const p = new Vector3(...t.vertices[k])
            .sub(new Vector3(...position))
            .applyMatrix4(axis.clone().transpose())
          return [p.x / (rx * rx), p.y / (h * h), p.z / (rz * rz)] as Point
        })
        add('edge', ids, uv, normals)
      }
    }
    if (hemi) add('bottom', ring(0).slice().reverse())
    t.inside = [new Vector3(...position).add(new Vector3(0, hemi ? h / 2 : 0, 0)).toArray()]
    return t
  }
  const closed = Math.abs(angle) === 360
  const hollow = !cone && ratio < 1
  const lower = hollow ? -1 : vertex([0, 0, 0])
  const upper = hollow ? -1 : vertex([0, h, 0])
  const segments = Array.from({ length: closed ? count : count + 1 }, (_, i) => {
    const theta = (box ? Math.PI / 4 : 0) + tau * (Math.min(0, angle) / 360 + (turns * i) / count)
    const x = Math.cos(theta) * (box ? Math.SQRT2 : 1),
      z = -Math.sin(theta) * (box ? Math.SQRT2 : 1)
    const at = (r: number, y: number) => vertex([rx * x * r, y, rz * z * r])
    return {
      base: at(1, 0),
      top: cone ? upper : at(1, h),
      inner: hollow ? at(1 - ratio, 0) : lower,
      cap: hollow ? at(1 - ratio, h) : upper,
      normal: [x / rx, cone ? 1 / h : 0, z / rz] as Point,
    }
  })
  for (let i = 0; i < count; i++) {
    const a = segments[i],
      b = segments[(i + 1) % segments.length]
    const s = i / count,
      e = (i + 1) / count
    if (cone) {
      const peak = a.normal.map((v, j) => (v + b.normal[j]) / 2) as Point
      add(
        'edge',
        [a.base, b.base, upper],
        [
          [s, 0],
          [e, 0],
          [(s + e) / 2, 1],
        ],
        [a.normal, b.normal, peak],
      )
    } else {
      add(
        'outside',
        [a.base, b.base, b.top, a.top],
        [
          [s, 0],
          [e, 0],
          [e, 1],
          [s, 1],
        ],
        [a.normal, b.normal, b.normal, a.normal],
      )
      if (hollow)
        add(
          'inside',
          [b.inner, a.inner, a.cap, b.cap],
          [
            [e, 0],
            [s, 0],
            [s, 1],
            [e, 1],
          ],
        )
      add('top', hollow ? [a.cap, a.top, b.top, b.cap] : [upper, a.top, b.top])
    }
    add('bottom', hollow ? [a.inner, b.inner, b.base, a.base] : [lower, b.base, a.base])
  }
  if (!closed) {
    const a = segments[0],
      b = segments.at(-1)!
    add('startside', cone ? [lower, a.base, upper] : [a.inner, a.base, a.top, a.cap])
    add('endside', cone ? [b.base, lower, upper] : [b.base, b.inner, b.cap, b.top])
  }
  if (first(n, 'flipz')) {
    for (const p of t.vertices) p[1] = 2 * position[1] + h - p[1]
    for (const normal of t.normals) normal[1] *= -1
    return reversed(t)
  }
  return t
}
