// Offline importer for the supplied Apocalypse BZW export. The game only
// ships the indexed numeric result, never the source, settings or remote URLs.
import { createHash } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { deflateSync, strToU8 } from 'fflate'
import { Matrix4 } from 'three'
import type {
  ApocalypseGate,
  ApocalypseMaterial,
  PackedApocalypse,
  SurfaceInstance,
} from '../src/shared/apocalypse.js'
import {
  all,
  first,
  field,
  label,
  fail,
  parse,
  point,
  size,
  numbers,
  material,
  matrix,
  mesh,
  placement,
  primitive,
  flags,
  type Node,
} from './bzw/format.js'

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
