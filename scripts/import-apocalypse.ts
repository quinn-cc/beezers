// Offline importer for the supplied Apocalypse BZW export. The game only
// ships the indexed numeric result, never the source, settings or remote URLs.
import { createHash } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { deflateSync, strToU8 } from 'fflate'
import { Matrix4, Vector3 } from 'three'
import type {
  ApocalypseGate,
  ApocalypseMaterial,
  ApocalypsePoint as Point,
  PackedApocalypse,
  SurfaceInstance,
  SurfaceTemplate,
} from '../src/shared/apocalypse.js'

interface Node {
  tag: string
  line: number
  args: string[]
  children: Node[]
}
const blocks = new Set([
  'world',
  'options',
  'material',
  'texturematrix',
  'dynamiccolor',
  'physics',
  'mesh',
  'group',
  'base',
  'pyramid',
  'box',
  'teleporter',
  'link',
  'zone',
  'drawinfo',
  'lod',
])
const fields = new Set([
  '-c',
  '-mp',
  '-j',
  '+r',
  '-sa',
  '-st',
  '-sw',
  '-a',
  '-ms',
  '-set',
  'flagheight',
  'name',
  'alpha',
  'fixedscale',
  'scale',
  'shift',
  'spin',
  'center',
  'ambient',
  'diffuse',
  'specular',
  'shininess',
  'addtexture',
  'texmat',
  'dyncol',
  'nolighting',
  'noculling',
  'noradar',
  'noshadow',
  'nosorting',
  'groupalpha',
  'linear',
  'inside',
  'vertex',
  'normal',
  'texcoord',
  'vertices',
  'normals',
  'texcoords',
  'matref',
  'passable',
  'drivethrough',
  'shootthrough',
  'ricochet',
  'phydrv',
  'matswap',
  'position',
  'rotation',
  'size',
  'color',
  'border',
  'from',
  'to',
  'safety',
  'extents',
  'sphere',
  'corner',
  'lengthperpixel',
  'dlist',
  'tris',
])
function fail(n: Node, message: string): never {
  throw Error('BZW line ' + n.line + ' (' + n.tag + ') ' + message)
}
function parse(source: string) {
  const root: Node = { tag: 'root', line: 0, args: [], children: [] }
  const stack = [root]
  for (const [i, raw] of source.split(/\r?\n/).entries()) {
    const text = raw.split('#')[0].trim()
    if (!text) continue
    const [key, ...args] = text.split(/\s+/)
    const tag = key.toLowerCase()
    const parent = stack[stack.length - 1]
    const n: Node = { tag, args, line: i + 1, children: [] }
    if (tag === 'end' || tag === 'endface' || tag === 'enddef') {
      const close = parent.tag === 'define' ? 'enddef' : parent.tag === 'face' ? 'endface' : 'end'
      if (tag !== close || parent === root) fail(n, 'unexpected terminator')
      stack.pop()
      continue
    }
    parent.children.push(n)
    if (blocks.has(tag) || tag === 'define' || tag === 'face' || (parent.tag === 'lod' && tag === 'matref'))
      stack.push(n)
    else if (!fields.has(tag)) fail(n, 'unsupported directive')
  }
  if (stack.length !== 1) fail(stack[stack.length - 1], 'unterminated object')
  return root
}
const all = (n: Node, tag: string) => n.children.filter((c) => c.tag === tag)
const first = (n: Node, tag: string) => n.children.find((c) => c.tag === tag)
const field = (n: Node, tag: string) => first(n, tag) ?? fail(n, 'missing ' + tag)
const label = (n: Node, tag: string) => first(n, tag)?.args[0] ?? ''
function numbers(n: Node, count?: number) {
  const values = n.args.map(Number)
  if ((count !== undefined && values.length !== count) || !values.every(Number.isFinite))
    fail(n, 'invalid numeric value')
  return values
}
function point(n: Node): Point {
  const [x, y, z] = numbers(n, 3)
  return [x, z, -y]
}
function size(n: Node): Point {
  const [x, y, z] = numbers(n, 3)
  return [x, z, y]
}
function placement(n: Node) {
  return {
    position: point(field(n, 'position')),
    size: size(field(n, 'size')),
    rotation: numbers(field(n, 'rotation'), 1)[0],
  }
}
function flags(n: Node) {
  return (
    (first(n, 'passable') ? 3 : 0) |
    (first(n, 'drivethrough') ? 1 : 0) |
    (first(n, 'shootthrough') ? 2 : 0) |
    (first(n, 'ricochet') ? 4 : 0)
  )
}
function material(n: Node, index: number): ApocalypseMaterial {
  const color = (key: string, v: number): ApocalypseMaterial['diffuse'] =>
    first(n, key) ? (numbers(field(n, key), 4) as ApocalypseMaterial['diffuse']) : [v, v, v, 1]
  return {
    name: label(n, 'name') || String(index),
    diffuse: color('diffuse', 1),
    ambient: color('ambient', 0.2),
    specular: color('specular', 0),
    shininess: Number(label(n, 'shininess')),
    texture: label(n, 'addtexture').split('/').at(-1)!,
    textureMatrix: label(n, 'texmat'),
    dynamicColor: label(n, 'dyncol'),
    noLighting: !!first(n, 'nolighting'),
    noCulling: !!first(n, 'noculling'),
    noRadar: !!first(n, 'noradar'),
    noShadow: !!first(n, 'noshadow'),
    noSorting: !!first(n, 'nosorting'),
    groupAlpha: !!first(n, 'groupalpha'),
  }
}

function mesh(n: Node, definition: string): SurfaceTemplate {
  const draw = first(n, 'drawinfo')
  const result: SurfaceTemplate = {
    definition,
    kind: draw ? 'draw' : 'mesh',
    line: n.line,
    vertices: all(n, 'vertex').map(point),
    normals: all(n, 'normal').map(point),
    uv: all(n, 'texcoord').map((c) => numbers(c, 2) as [number, number]),
    inside: all(n, 'inside').map(point),
    faces: [],
  }
  const mask = flags(n)
  for (const face of all(n, 'face')) {
    const vertices = numbers(field(face, 'vertices'))
    const indices = (tag: string) => (first(face, tag) ? numbers(field(face, tag), vertices.length) : [])
    result.faces.push([
      vertices,
      indices('normals'),
      indices('texcoords'),
      label(face, 'matref'),
      flags(face) | mask,
      label(face, 'phydrv'),
    ])
  }
  if (draw) {
    // The fence has one visual LOD. Its second mesh carries the actual
    // collision planes. "sphere" entries are culling bounds, not obstacles.
    const corners = all(draw, 'corner').map((c) => numbers(c, 3))
    if (all(draw, 'lod').length !== 1) fail(draw, 'expected one draw level')
    for (const mat of all(field(draw, 'lod'), 'matref')) {
      for (const tris of all(mat, 'tris')) {
        const indices = numbers(tris)
        if (indices.length % 3) fail(tris, 'incomplete triangle')
        for (let i = 0; i < indices.length; i += 3) {
          const triangle = indices
            .slice(i, i + 3)
            .map((index) => corners[index] ?? fail(tris, 'missing corner'))
          const ids = (column: number) => triangle.map((c) => c[column])
          result.faces.push([ids(0), ids(1), ids(2), mat.args[0], 3, ''])
        }
      }
    }
  }
  for (const [vertices, normals, uv] of result.faces) {
    if (
      vertices.length < 3 ||
      vertices.some((i) => !result.vertices[i]) ||
      normals.some((i) => !result.normals[i]) ||
      uv.some((i) => !result.uv[i])
    )
      fail(n, 'invalid mesh corner')
  }
  return result
}

function primitive(n: Node, definition: string): SurfaceTemplate {
  const {
    position,
    rotation,
    size: [x, y, z],
  } = placement(n)
  const kind =
    n.tag === 'teleporter' ? 'frame' : n.tag === 'base' ? 'base' : n.tag === 'box' ? 'box' : 'pyramid'
  const result: SurfaceTemplate = {
    kind,
    definition,
    line: n.line,
    vertices: [],
    inside: [],
    faces: [],
    normals: [],
    uv: [],
  }
  const name = kind === 'base' ? 'base-' + label(n, 'color') : kind
  const add = (...indices: number[]) => result.faces.push([indices, [], [], name, flags(n), ''])
  if (kind === 'frame') {
    // BZW's upright frame is an inverted U, open at the bottom. The
    // authored breadth grows by one border on each side of the opening.
    const b = Number(label(n, 'border'))
    const inner = z + b,
      outer = inner + b,
      top = y + b
    const side = [
      [0, -outer],
      [0, -inner],
      [y, -inner],
      [y, inner],
      [0, inner],
      [0, outer],
      [top, outer],
      [top, -outer],
      [y, -outer],
      [y, outer],
    ]
    for (const depth of [b / 2, -b / 2])
      for (const [height, width] of side) result.vertices.push([depth, height, width])
    for (const face of [
      [0, 8, 2, 1],
      [4, 3, 9, 5],
      [8, 7, 6, 9],
    ]) {
      add(...face)
      add(...face.reverse().map((i) => i + 10))
    }
    for (const [a, c] of [
      [0, 7],
      [7, 6],
      [6, 5],
      [4, 3],
      [3, 2],
      [2, 1],
    ])
      add(a, a + 10, c + 10, c)
  } else {
    result.vertices = [
      [-x, 0, -z],
      [x, 0, -z],
      [x, 0, z],
      [-x, 0, z],
    ]
    add(0, 1, 2, 3)
    if (kind === 'pyramid') {
      result.vertices.push([0, y, 0])
      for (let i = 0; i < 4; i++) add(i, 4, (i + 1) % 4)
    } else {
      for (let i = 0; i < 4; i++) {
        const [px, , pz] = result.vertices[i]
        result.vertices.push([px, y, pz])
        const j = (i + 1) % 4
        add(i, i + 4, j + 4, j)
      }
      add(4, 7, 6, 5)
    }
  }
  const transform = new Matrix4().makeRotationY((rotation * Math.PI) / 180).setPosition(...position)
  result.vertices = result.vertices.map((p) => new Vector3(...p).applyMatrix4(transform).toArray())
  return result
}

function matrix(m: Matrix4): SurfaceInstance['transform'] {
  const e = m.elements
  return [e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14]]
}
function groupTransform(n: Node) {
  const m = new Matrix4()
  for (const step of n.children) {
    if (step.tag === 'shift') m.premultiply(new Matrix4().makeTranslation(...point(step)))
    if (step.tag === 'scale') m.premultiply(new Matrix4().makeScale(...size(step)))
    if (step.tag === 'spin') {
      const [angle, x, y, z] = numbers(step, 4)
      if (x !== 0 || y !== 0 || z !== 1) fail(step, 'this export only rotates about vertical')
      const rotation = new Matrix4().makeRotationY((angle * Math.PI) / 180)
      // Exact quarter turns keep opposing seams coincident.
      if (angle % 90 === 0)
        rotation.elements.forEach((v, i) => {
          rotation.elements[i] = Math.round(v)
        })
      m.premultiply(rotation)
    }
  }
  return m
}
export function compileApocalypse(text: string): PackedApocalypse {
  const root = parse(text)
  const rawSize = all(field(root, 'options'), '-set').find((n) => n.args[0] === '_worldSize')?.args[1]
  if (Number(rawSize) !== 800) fail(root, 'expected the 800 unit Apocalypse world')
  const data: PackedApocalypse = {
    size: Number(rawSize),
    materials: {},
    textureMatrices: {},
    dynamicColors: {},
    drivers: {},
    bases: [],
    gates: [],
    zones: [],
    templates: [],
    instances: [],
  }
  const sourceMaterials = all(root, 'material').map(material)
  for (const mat of sourceMaterials) data.materials[mat.name] = mat
  const primitiveColors: Record<string, ApocalypseMaterial['diffuse']> = {
    box: [0.68, 0.61, 0.54, 1],
    pyramid: [0.53, 0.56, 0.57, 1],
    'base-1': [0.98, 0.03, 0.07, 1],
    'base-2': [0.09, 0.68, 0.02, 1],
    frame: [0.93, 0.62, 0.1, 1],
  }
  for (const [name, diffuse] of Object.entries(primitiveColors))
    data.materials[name] = { ...material(root, -1), name, diffuse }
  for (const n of all(root, 'texturematrix')) {
    data.textureMatrices[label(n, 'name')] = Object.fromEntries(
      n.children.filter((c) => c.tag !== 'name').map((c) => [c.tag, numbers(c)]),
    )
  }
  for (const n of all(root, 'dynamiccolor')) {
    const alpha = field(n, 'alpha')
    if (alpha.args[0] !== 'sequence') fail(alpha, 'unknown alpha animation')
    data.dynamicColors[label(n, 'name')] = numbers({ ...alpha, args: alpha.args.slice(1) })
  }
  for (const n of all(root, 'physics')) data.drivers[label(n, 'name')] = point(field(n, 'linear'))
  for (const n of all(root, 'base')) {
    const color = Number(label(n, 'color'))
    if (color !== 1 && color !== 2) fail(n, 'unknown team')
    data.bases.push({ ...placement(n), color })
  }
  for (const n of all(root, 'zone'))
    data.zones.push({ ...placement(n), safety: first(n, 'safety') ? numbers(field(n, 'safety')) : [] })
  const link = (name: string) => name.replace(/^\//, '')
  const links = new Map(all(root, 'link').map((n) => [link(label(n, 'from')), link(label(n, 'to'))]))
  for (const n of all(root, 'teleporter')) {
    const name = link(n.args[0])
    const gate: ApocalypseGate = {
      ...placement(n),
      name,
      border: numbers(field(n, 'border'), 1)[0],
      front: links.get(name + ':f') ?? fail(n, 'missing front link'),
      back: links.get(name + ':b') ?? fail(n, 'missing back link'),
    }
    data.gates.push(gate)
  }
  for (const target of links.values()) if (!links.has(target)) fail(root, 'unknown link ' + target)

  // Keep one indexed copy per authored mesh, including dormant templates.
  // Expansion traverses only the root's placement tree.
  const definitions = new Map(all(root, 'define').map((n) => [n.args[0], n]))
  const templates = new Map<Node, number>()
  for (const container of [...definitions.values(), root]) {
    for (const n of container.children) {
      if (!['mesh', 'box', 'base', 'pyramid', 'teleporter'].includes(n.tag)) continue
      if (n.tag === 'teleporter' && !Number(label(n, 'border'))) continue
      const definition = container.args[0] ?? ''
      const item = n.tag === 'mesh' ? mesh(n, definition) : primitive(n, definition)
      for (const face of item.faces) {
        if (/^\d+$/.test(face[3]))
          face[3] = sourceMaterials[Number(face[3])]?.name ?? fail(n, 'missing material')
        if (!Object.hasOwn(data.materials, face[3])) fail(n, 'missing material ' + face[3])
        if (face[5] && !data.drivers[face[5]]) fail(n, 'unknown driver')
      }
      templates.set(n, data.templates.length)
      data.templates.push(item)
    }
  }
  type Context = Pick<SurfaceInstance, 'flags' | 'physics' | 'material' | 'swaps'>
  function expand(parent: Node, chain: string[], transform: Matrix4, context: Context) {
    for (const child of parent.children) {
      const template = templates.get(child)
      if (template !== undefined) {
        data.instances.push({
          template,
          group: chain.join('/'),
          transform: matrix(transform),
          normalTransform: matrix(transform.clone().invert().transpose()),
          ...context,
        })
      } else if (child.tag === 'group') {
        const group = child.args[0]
        if (chain.includes(group)) fail(child, 'recursive group')
        const target = definitions.get(group) ?? fail(child, 'unknown definition')
        const swaps = { ...context.swaps }
        for (const {
          args: [from, to],
        } of all(child, 'matswap')) {
          if (!data.materials[from] || !data.materials[to]) fail(child, 'unknown material swap')
          swaps[from] = context.swaps[to] || to
        }
        const material = context.material || label(child, 'matref')
        const physics = context.physics || label(child, 'phydrv')
        if (material && !data.materials[material]) fail(child, 'unknown material')
        if (physics && !data.drivers[physics]) fail(child, 'unknown driver')
        expand(target, [...chain, group], transform.clone().multiply(groupTransform(child)), {
          swaps,
          material,
          physics,
          flags: context.flags | flags(child),
        })
      }
    }
  }
  expand(root, [], new Matrix4(), { swaps: {}, material: '', physics: '', flags: 0 })
  return data
}
export function encodeApocalypse(source: string) {
  const data = compileApocalypse(source)
  const packed = Buffer.from(deflateSync(strToU8(JSON.stringify(data)), { level: 9 })).toString('base64')
  return { sha256: createHash('sha256').update(source).digest('hex'), packed }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2]
  if (!file) throw Error('Run node --import tsx scripts/import-apocalypse.ts <world.bzw> [--check]')
  const path = fileURLToPath(new URL('../src/shared/maps/apocalypse.json', import.meta.url))
  const asset = encodeApocalypse(readFileSync(file, 'utf8'))
  if (process.argv.includes('--check')) {
    const old = JSON.parse(readFileSync(path, 'utf8'))
    if (old.sha256 !== asset.sha256 || old.packed !== asset.packed)
      throw Error('Generated map is out of date')
  } else {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(asset, null, 2) + '\n')
  }
  console.log('Apocalypse', asset.sha256, Buffer.byteLength(asset.packed), 'bytes encoded')
}
