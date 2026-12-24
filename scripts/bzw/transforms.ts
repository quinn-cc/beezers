import { Matrix4, Vector3 } from 'three'
import { all, fail, first, label, numbers, point, size, type Node } from './format.js'
import type { Placement } from './options.js'

const degree = Math.PI / 180

export function transformations(root: Node) {
  const names = new Map<string, Node>()
  for (const [i, n] of all(root, 'transform').entries()) {
    names.set(String(i), n)
    if (label(n, 'name')) names.set(label(n, 'name'), n)
  }
  const cache = new Map<Node, Matrix4>()
  function transform(n: Node, chain: Node[] = []) {
    if (chain.length > 24 || chain.includes(n)) fail(n, 'recursive transform')
    const known = cache.get(n)
    if (known) return known
    const m = new Matrix4()
    for (const step of n.children) {
      let change = new Matrix4()
      switch (step.tag) {
        case 'shift':
          change.makeTranslation(...point(step))
          break
        case 'scale':
          change.makeScale(...size(step))
          break
        case 'shear': {
          const [x, y, z] = numbers(step, 3)
          change.set(1, x, 0, 0, z, 1, 0, 0, 0, -y, 1, 0, 0, 0, 0, 1)
          break
        }
        case 'spin': {
          const [angle, x, y, z] = numbers(step, 4)
          const axis = new Vector3(x, z, -y)
          if (!axis.lengthSq()) fail(step, 'empty rotation axis')
          change.makeRotationAxis(axis.normalize(), degree * angle)
          change.elements = change.elements.map((v) => (Math.abs(v) < 1e-12 ? 0 : v)) as Matrix4['elements']
          break
        }
        case 'xform': {
          const target = names.get(step.args[0]) ?? fail(step, 'unknown transform')
          change = transform(target, [...chain, n])
          break
        }
        default:
          continue
      }
      m.premultiply(change)
    }
    if (!m.elements.every(Number.isFinite) || Math.abs(m.determinant()) < 1e-10)
      fail(n, 'invalid or singular transform')
    cache.set(n, m)
    return m
  }
  return transform
}

export function scalar(n: Node, tag: string, value: number) {
  const field = first(n, tag)
  return field ? numbers(field, 1)[0] : value
}

const defaults: Record<string, number[]> = {
  base: [60, 60, 0],
  box: [30, 30, 9.42],
  pyramid: [8.2, 8.2, 10.25],
  teleporter: [0.5, 4.48, 20.16],
  zone: [1, 1, 1],
}
export function placed(n: Node) {
  const children = n.children.slice()
  if (!first(n, 'position')) {
    const pos = first(n, 'pos')?.args ?? ['0', '0', n.tag === 'sphere' ? '10' : '0']
    children.push({ tag: 'position', line: n.line, args: pos, children: [] })
  }
  if (!first(n, 'rotation')) children.push({ tag: 'rotation', line: n.line, args: ['0'], children: [] })
  const raw = first(n, 'size')
  const dims = raw ? numbers(raw, 3) : (defaults[n.tag] ?? [10, 10, 10])
  if (n.tag === 'sphere' && first(n, 'radius')) dims.fill(scalar(n, 'radius', 10))
  if (n.tag !== 'zone' && (!dims[0] || !dims[1] || (!dims[2] && n.tag !== 'base')))
    fail(n, 'zero-sized object')
  const sizeNode = { tag: 'size', line: n.line, args: dims.map((x) => String(Math.abs(x))), children: [] }
  if (raw) children[children.indexOf(raw)] = sizeNode
  else children.push(sizeNode)
  if (n.tag === 'teleporter' && !first(n, 'border'))
    children.push({ tag: 'border', line: n.line, args: ['1.12'], children: [] })
  if (dims[2] < 0 && ['pyramid', 'meshpyr', 'cone'].includes(n.tag) && !first(n, 'flipz'))
    children.push({ tag: 'flipz', line: n.line, args: [], children: [] })
  return { ...n, children }
}

// Positions and dimensions of interactive zones must remain representable
// as upright oriented rectangles, even when placed by a nested group.
export function projectedPlacement(n: Node, p: Placement, m: Matrix4): Placement {
  const origin = new Vector3(...p.position).applyMatrix4(m)
  const axes = m.clone().multiply(new Matrix4().makeRotationY(p.rotation * degree))
  const x = new Vector3().setFromMatrixColumn(axes, 0)
  const y = new Vector3().setFromMatrixColumn(axes, 1)
  const z = new Vector3().setFromMatrixColumn(axes, 2)
  if (Math.abs(x.y) + Math.abs(z.y) + Math.abs(y.x) + Math.abs(y.z) + Math.abs(x.dot(z)) > 1e-6 || y.y <= 0)
    fail(n, 'tilted or sheared bases, gates and zones cannot be represented')
  return {
    position: origin.toArray(),
    size: [p.size[0] * x.length(), p.size[1] * y.y, p.size[2] * z.length()],
    rotation: -Math.atan2(x.z, x.x) / degree,
  }
}
