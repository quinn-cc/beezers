// BZW input shared by the pinned Apocalypse build and offline world imports.
import { Matrix4, Vector3 } from 'three'
import type {
  ApocalypseMaterial,
  ApocalypsePoint as Point,
  SurfaceInstance,
  SurfaceTemplate,
} from '../../src/shared/apocalypse.js'

export interface Node {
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
export function fail(n: Node, message: string): never {
  throw Error('BZW line ' + n.line + ' (' + n.tag + ') ' + message)
}
const additionalBlocks = new Set([
  'waterlevel',
  'transform',
  'tetra',
  'arc',
  'cone',
  'sphere',
  'meshbox',
  'meshpyr',
  'weapon',
])

export function parse(source: string, extended = false) {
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
    const outer = parent.tag === 'root' || parent.tag === 'define'
    const object =
      (outer && (blocks.has(tag) || tag === 'define' || (extended && additionalBlocks.has(tag)))) ||
      (parent.tag === 'mesh' && (tag === 'face' || tag === 'drawinfo')) ||
      (parent.tag === 'drawinfo' && tag === 'lod') ||
      (parent.tag === 'lod' && tag === 'matref')
    if (object) stack.push(n)
    else if (outer || (!extended && !fields.has(tag))) fail(n, 'unsupported directive')
    if (stack.length > 32) fail(n, 'nesting is too deep')
  }
  if (stack.length !== 1) fail(stack[stack.length - 1], 'unterminated object')
  return root
}
export const all = (n: Node, tag: string) => n.children.filter((c) => c.tag === tag)
export const first = (n: Node, tag: string) => n.children.find((c) => c.tag === tag)
export const field = (n: Node, tag: string) => first(n, tag) ?? fail(n, 'missing ' + tag)
export const label = (n: Node, tag: string) => first(n, tag)?.args[0] ?? ''
export function numbers(n: Node, count?: number) {
  const values = n.args.map(Number)
  if ((count !== undefined && values.length !== count) || !values.every(Number.isFinite))
    fail(n, 'invalid numeric value')
  return values
}
export function point(n: Node): Point {
  const [x, y, z] = numbers(n, 3)
  return [x, z, -y]
}
export function size(n: Node): Point {
  const [x, y, z] = numbers(n, 3)
  return [x, z, y]
}
export function placement(n: Node) {
  return {
    position: point(field(n, 'position')),
    size: size(field(n, 'size')),
    rotation: numbers(field(n, 'rotation'), 1)[0],
  }
}
export function flags(n: Node) {
  return (
    (first(n, 'passable') ? 3 : 0) |
    (first(n, 'drivethrough') ? 1 : 0) |
    (first(n, 'shootthrough') ? 2 : 0) |
    (first(n, 'ricochet') ? 4 : 0)
  )
}
export function material(n: Node, index: number): ApocalypseMaterial {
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

export function mesh(n: Node, definition: string): SurfaceTemplate {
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

export function primitive(n: Node, definition: string): SurfaceTemplate {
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

export function matrix(m: Matrix4): SurfaceInstance['transform'] {
  const e = m.elements
  return [e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14]]
}
