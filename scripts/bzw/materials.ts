import { Color, SRGBColorSpace } from 'three'
import type { ApocalypseMaterial, PackedApocalypse } from '../../src/shared/apocalypse.js'
import { type Asset, TextureLibrary } from './art.js'
import { all, fail, label, material, numbers, type Node } from './format.js'
import type { Warn } from './options.js'

type Rgba = ApocalypseMaterial['diffuse']
export function rgba(n: Node): Rgba {
  const [name, alpha = '1'] = n.args
  if (
    name &&
    Object.hasOwn(Color.NAMES, name.toLowerCase()) &&
    n.args.length <= 2 &&
    Number.isFinite(Number(alpha))
  ) {
    const c = new Color(name.toLowerCase()).getRGB(new Color(), SRGBColorSpace)
    return [c.r, c.g, c.b, Number(alpha)]
  }
  const values = numbers(n)
  if (values.length === 3) values.push(1)
  if (values.length !== 4) fail(n, 'expected RGB or RGBA')
  return values as Rgba
}

// Material ids in the packed file are generated locally. Keep the source
// name in the record and resolve both named and indexed references.
const attributes = new Set([
  'ambient',
  'color',
  'diffuse',
  'specular',
  'emission',
  'shininess',
  'texture',
  'addtexture',
  'notextures',
  'matref',
  'resetmat',
  'texmat',
  'dyncol',
  'alphathresh',
  'nolighting',
  'noculling',
  'noshadow',
  'noradar',
  'nosorting',
  'groupalpha',
  'notexalpha',
  'notexcolor',
  'spheremap',
  'occluder',
])
const primitives: Record<string, { textures: string[]; color: Rgba }> = {
  ground: { textures: ['std_ground', 'ground'], color: [1, 1, 1, 1] },
  brick: { textures: ['boxwall', 'brick'], color: [0.76, 0.51, 0.37, 1] },
  roof: { textures: ['boxroof', 'roof'], color: [0.64, 0.58, 0.51, 1] },
  pyramid: { textures: ['pyrwall', 'pyramid'], color: [0.7, 0.73, 0.79, 1] },
  frame: { textures: ['caution', 'teleporter'], color: [0.96, 0.63, 0.12, 1] },
  mesh: { textures: [], color: [0.81, 0.83, 0.87, 1] },
  'base-1': { textures: ['red_base'], color: [0.98, 0.15, 0.13, 1] },
  'base-2': { textures: ['green_base'], color: [0.12, 0.77, 0.25, 1] },
  'base-3': { textures: ['blue_base'], color: [0.22, 0.46, 0.97, 1] },
  'base-4': { textures: ['purple_base'], color: [0.62, 0.27, 0.89, 1] },
}

export function surfaceLibrary(
  root: Node,
  data: PackedApocalypse,
  library: TextureLibrary,
  mapping: Record<string, string>,
  warn: Warn,
) {
  const used = new Map<string, Asset>()
  const ids = new Map<string, string>(),
    aliases: string[] = []
  const dedup = new Map<string, string>()
  const { materials } = data
  function resolve(n: Node, ref: string, optional = false) {
    const file = Object.hasOwn(mapping, ref) ? mapping[ref] : undefined
    const asset = library.resolve(n, file ?? ref, optional && !file)
    if (asset) used.set(ref, asset)
    return asset?.output
  }
  function role(name: string) {
    const id = '@' + name
    if (!materials[id]) {
      const { textures, color } = primitives[name]
      let texture = ''
      for (const ref of [id, ...textures]) {
        texture = resolve(root, ref, true) ?? ''
        if (texture) break
      }
      materials[id] = { ...material(root, -1), name: id, texture, diffuse: texture ? [1, 1, 1, 1] : color }
      if (!texture && textures.length)
        warn(root, 'No local ' + id + ' art supplied. Using the built-in fallback.')
    }
    return id
  }
  const ref = (n: Node, key = n.args[0]) =>
    ids.get(key) ??
    (/^\d+$/.test(key) ? aliases[Number(key)] : undefined) ??
    fail(n, 'unknown material ' + key)
  function save(m: ApocalypseMaterial) {
    const key = JSON.stringify(m)
    let id = dedup.get(key)
    if (!id) {
      if (dedup.size >= 1024) fail(root, 'too many distinct materials')
      id = 'm' + dedup.size
      dedup.set(key, id)
      materials[id] = m
    }
    return id
  }
  function applied(parent: string, fields: Node[], name?: string) {
    const initial = () => ({ ...material(root, -1), name: name ?? '' })
    let mat = parent ? { ...materials[parent] } : initial()
    let touched = false
    for (const n of fields) {
      if (!attributes.has(n.tag)) continue
      touched = true
      const arg = n.args[0] ?? ''
      switch (n.tag) {
        case 'resetmat':
          mat = initial()
          break
        case 'matref':
          mat = { ...materials[ref(n)] }
          break
        case 'diffuse':
        case 'color':
          mat.diffuse = rgba(n)
          break
        case 'specular':
        case 'ambient':
        case 'emission':
          mat[n.tag] = rgba(n)
          break
        case 'shininess':
          mat.shininess = numbers(n, 1)[0]
          break
        case 'alphathresh':
          mat.alphaThreshold = numbers(n, 1)[0]
          break
        case 'texture':
        case 'addtexture': {
          const img = resolve(n, arg)!
          if (n.tag === 'addtexture' && mat.texture)
            warn(n, 'All texture layers copied. Only the last layer is displayed.')
          mat.texture = img
          break
        }
        case 'notextures':
          mat.texture = ''
          break
        case 'nolighting':
          mat.noLighting = true
          break
        case 'noculling':
          mat.noCulling = true
          break
        case 'noshadow':
          mat.noShadow = true
          break
        case 'noradar':
          mat.noRadar = true
          break
        case 'nosorting':
          mat.noSorting = true
          break
        case 'groupalpha':
          mat.groupAlpha = true
          break
        case 'texmat':
          if (arg !== '-1' && !Object.hasOwn(data.textureMatrices, arg))
            fail(n, 'unknown texture matrix ' + arg)
          mat.textureMatrix = arg === '-1' ? '' : arg
          break
        case 'dyncol':
          if (arg !== '-1') warn(n, 'Animated colours use their static diffuse colour.')
          break
        case 'occluder':
          break
        case 'notexcolor':
          mat.diffuse = [1, 1, 1, mat.diffuse[3]]
          break
        default:
          warn(n, 'The ' + n.tag + ' texture option is unsupported.')
      }
    }
    if (name !== undefined) mat.name = name
    if (mat.textureMatrix && !Object.hasOwn(data.textureMatrices, mat.textureMatrix))
      fail(root, 'unknown texture matrix ' + mat.textureMatrix)
    return touched || name !== undefined ? save(mat) : parent
  }
  for (const [i, m] of all(root, 'texturematrix').entries()) {
    const name = label(m, 'name') || String(i)
    if (Object.hasOwn(data.textureMatrices, name) || Object.hasOwn(data.textureMatrices, String(i)))
      fail(m, 'duplicate texture matrix')
    const fields: Record<string, number[]> = Object.create(null)
    for (const attr of m.children) {
      if (attr.tag === 'name') continue
      if (['fixedshift', 'fixedscale', 'fixedspin', 'fixedcenter'].includes(attr.tag))
        fields[attr.tag] = numbers(attr, attr.tag === 'fixedspin' ? 1 : 2)
      else warn(attr, 'Animated texture matrix components are not applied.')
    }
    data.textureMatrices[name] = fields
    data.textureMatrices[String(i)] = fields
  }
  for (const [i, m] of all(root, 'material').entries()) {
    const name = label(m, 'name') || String(i)
    if (ids.has(name)) fail(m, 'duplicate material ' + name)
    const id = applied('', m.children, name)
    aliases.push(id)
    ids.set(name, id)
  }
  const tint = (source: string, colour?: Rgba) => {
    if (!colour) return source
    const base = materials[source]
    return save({ ...base, diffuse: base.diffuse.map((v, i) => v * colour[i]) as Rgba })
  }
  role('ground')
  return { role, ref, applied, tint, used }
}
export type Surfaces = ReturnType<typeof surfaceLibrary>
