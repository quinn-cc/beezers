import { Matrix4 } from 'three'
import type {
  ApocalypseBase,
  ApocalypseMaterial,
  PackedApocalypse,
  SurfaceTemplate,
} from '../../src/shared/apocalypse.js'
import { expandApocalypse } from '../../src/shared/apocalypse.js'
import { triangulate } from '../../src/shared/triangulate.js'
import { type TextureLibrary } from './art.js'
import {
  all,
  fail,
  field,
  first,
  label,
  flags,
  matrix,
  mesh,
  numbers,
  placement,
  point,
  type Node,
} from './format.js'
import { rgba, surfaceLibrary, type Surfaces } from './materials.js'
import { type Warn, type Zone } from './options.js'
import { flatSolid, reversed, rounded, tetra } from './solids.js'
import { placed, projectedPlacement, transformations, scalar } from './transforms.js'

type Context = {
  flags: number
  override: string
  driver: string
  swaps: Map<string, string>
  tint?: ApocalypseMaterial['diffuse']
  team?: ApocalypseBase['color']
}
function team(n: Node): ApocalypseBase['color'] {
  const code = numbers(n, 1)[0]
  if (code !== 1 && code !== 2 && code !== 3 && code !== 4) fail(n, 'expected team 1 to 4')
  return code
}

function meshTemplate(n: Node, definition: string, paints: Surfaces, warn: Warn) {
  const draw = first(n, 'drawinfo')
  if (draw) {
    const levels = all(draw, 'lod')
    if (levels.length > 1) {
      warn(draw, 'Using the most detailed draw level.')
      draw.children = draw.children.filter((c) => c.tag !== 'lod' || c === levels[0])
    }
    for (const lod of all(draw, 'lod'))
      for (const m of all(lod, 'matref'))
        if (m.children.some((c) => !['tris', 'sphere', 'dlist'].includes(c.tag)))
          fail(m, 'drawInfo requires triangle lists')
  }
  const t = mesh(n, definition)
  let inherited = '',
    driver = '',
    i = 0
  for (const part of n.children) {
    if (part.tag === 'phydrv') driver = part.args[0]
    if (part.tag !== 'face') {
      inherited = paints.applied(inherited, [part])
      continue
    }
    const f = t.faces[i++]
    f[3] = paints.applied(inherited, part.children) || paints.role('mesh')
    f[5] = f[5] || driver
    if (f[0].length > 1024) fail(part, 'polygon has more than 1024 corners')
    if (first(part, 'smoothbounce')) warn(part, 'Ricochets use face normals.')
  }
  for (; i < t.faces.length; i++) t.faces[i][3] = paints.ref(n, t.faces[i][3])
  if (!t.faces.length) fail(n, 'empty mesh')
  return t
}

export function geometry(
  root: Node,
  size: number,
  library: TextureLibrary,
  mapping: Record<string, string>,
  warn: Warn,
) {
  const data: PackedApocalypse = {
    size,
    materials: {},
    textureMatrices: Object.create(null),
    dynamicColors: {},
    drivers: Object.create(null),
    bases: [],
    gates: [],
    zones: [],
    templates: [],
    instances: [],
  }
  const zones: Zone[] = []
  const paints = surfaceLibrary(root, data, library, mapping, warn)
  const transforms = transformations(root)
  const definitions = new Map<string, Node>()
  for (const n of all(root, 'define')) {
    const key = n.args[0]
    if (!key || definitions.has(key)) fail(n, 'missing or duplicate group name')
    definitions.set(key, n)
  }
  for (const [i, n] of all(root, 'physics').entries()) {
    const driver = label(n, 'name') || String(i)
    const velocity = first(n, 'linear') ? point(field(n, 'linear')) : ([0, 0, 0] as [number, number, number])
    if (n.children.some((a) => a.tag !== 'linear' && a.tag !== 'name'))
      warn(n, 'Only constant linear driver velocity carries over.')
    data.drivers[driver] = velocity
    data.drivers[String(i)] = velocity
  }
  const drivers = (key: string, n: Node) => {
    if (!key || key === '-1') return ''
    if (!Object.hasOwn(data.drivers, key)) fail(n, 'unknown physics driver ' + key)
    return key
  }
  const templates = new Map<string, number>()
  let objects = 0,
    corners = 0
  function visit(container: Node, chain: string[], parent: Matrix4, ctx: Context) {
    for (const raw of container.children) {
      if (++objects > 50000) fail(raw, 'group expansion is too large')
      if (
        [
          'options',
          'world',
          'material',
          'texturematrix',
          'dynamiccolor',
          'physics',
          'link',
          'transform',
          'define',
        ].includes(raw.tag)
      )
        continue
      if (raw.tag === 'weapon' || raw.tag === 'waterlevel') {
        warn(raw, 'World weapons and water hazards have no matching rule.')
        continue
      }
      const m = parent.clone().multiply(transforms(raw))
      if (!m.elements.every(Number.isFinite) || Math.abs(m.determinant()) < 1e-10)
        fail(raw, 'invalid group transform')
      if (raw.tag === 'group') {
        const name = raw.args[0]
        const def = definitions.get(name) ?? fail(raw, 'unknown definition ' + name)
        if (chain.length >= 24 || chain.includes(name)) fail(raw, 'recursive or deeply nested group')
        const swaps = new Map(ctx.swaps)
        for (const swap of all(raw, 'matswap')) {
          const to = paints.ref(swap, swap.args[1])
          swaps.set(paints.ref(swap), ctx.swaps.get(to) ?? to)
        }
        const colour = first(raw, 'tint')
        const tint = colour
          ? (rgba(colour).map((v, i) => v * (ctx.tint?.[i] ?? 1)) as Context['tint'])
          : ctx.tint
        visit(def, [...chain, name], m, {
          flags: ctx.flags | flags(raw),
          swaps,
          tint,
          team: ctx.team ?? (first(raw, 'team') ? team(field(raw, 'team')) : undefined),
          driver: ctx.driver || drivers(label(raw, 'phydrv'), raw),
          override: ctx.override || (first(raw, 'matref') ? paints.ref(field(raw, 'matref')) : ''),
        })
        continue
      }
      let n = ['mesh', 'tetra'].includes(raw.tag) ? raw : placed(raw)
      if (first(n, 'smoothbounce')) warn(n, 'Ricochets use face normals.')
      if (first(n, 'outside')) {
        if (n.tag === 'mesh') warn(n, 'Surface normals determine the solid side of mesh faces.')
      }
      if (n.tag === 'zone' || n.tag === 'base' || n.tag === 'teleporter') {
        const projected = projectedPlacement(n, placement(n), m)
        if (n.tag === 'zone') {
          zones.push({ ...projected, node: n })
          data.zones.push({ ...projected, safety: first(n, 'safety') ? numbers(field(n, 'safety')) : [] })
          if (first(n, 'team') || first(n, 'safety'))
            warn(n, 'Team spawn and safety zones are recorded. Spawns follow Beezers rules.')
          continue
        }
        if (n.tag === 'base') {
          const color = ctx.team ?? team(field(n, 'color'))
          data.bases.push({ ...projected, color })
          if (first(n, 'oncap')) warn(n, 'On-capture weapons are not available.')
          if (!projected.size[1]) continue
          n = {
            ...n,
            children: n.children.map((c) => (c.tag === 'color' ? { ...c, args: [String(color)] } : c)),
          }
        } else {
          const name = label(n, 'name') || n.args[0] || 'gate' + data.gates.length
          const border = scalar(n, 'border', 1.12)
          if (border < 0) fail(n, 'negative border')
          const path = [...chain, name].join('/')
          if (data.gates.some((g) => g.name === path)) fail(n, 'duplicate gate name')
          const scale = projected.size[2] / placement(n).size[2]
          data.gates.push({ ...projected, name: path, border: border * scale, front: '', back: '' })
          if (border === 0) continue
        }
      }
      const reflected = m.determinant() < 0
      const key = n.line + '/' + reflected + '/' + (ctx.team ?? '')
      let index = templates.get(key)
      if (index === undefined) {
        const group = container.args[0] ?? ''
        let t: SurfaceTemplate
        switch (n.tag) {
          case 'mesh':
            t = meshTemplate(n, group, paints, warn)
            break
          case 'tetra':
            t = tetra(n, group, paints, warn)
            break
          case 'box':
          case 'pyramid':
          case 'base':
          case 'teleporter':
            t = flatSolid(n, group, paints)
            break
          case 'sphere':
          case 'meshbox':
          case 'meshpyr':
          case 'cone':
          case 'arc':
            t = rounded(n, group, paints)
            break
          default:
            fail(n, 'unsupported object')
        }
        for (const f of t.faces) f[5] = drivers(f[5], n)
        index = data.templates.push(reflected ? reversed(t) : t) - 1
        templates.set(key, index)
      }
      const swaps: Record<string, string> = {}
      for (const f of data.templates[index].faces) {
        corners += f[0].length
        if (corners > 550000) fail(n, 'more than 550000 expanded face corners')
        const id = paints.tint(ctx.override || ctx.swaps.get(f[3]) || f[3], ctx.tint)
        if (id !== f[3]) swaps[f[3]] = id
      }
      data.instances.push({
        template: index,
        group: chain.join('/'),
        transform: matrix(m),
        normalTransform: matrix(m.clone().invert().transpose()),
        swaps,
        material: '',
        flags: ctx.flags,
        physics: ctx.driver,
      })
    }
  }
  visit(root, [], new Matrix4(), { flags: 0, swaps: new Map(), override: '', driver: '' })
  const expanded = expandApocalypse(data)
  for (const m of expanded.meshes) {
    const n = { ...root, line: m.line, tag: m.kind }
    for (const p of m.vertices)
      if (p.some((x) => !Number.isFinite(x) || Math.abs(x) > 10000)) fail(n, 'invalid or extreme vertex')
    for (const f of m.faces) {
      if (Math.hypot(...f.normal) < 0.99 || !triangulate(f).length) fail(n, 'degenerate face')
      if (f.normals.some((v) => v.some((x) => !Number.isFinite(x)))) fail(n, 'invalid normal')
    }
  }
  return { data, expanded, zones, used: paints.used }
}
