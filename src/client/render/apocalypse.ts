import * as T from 'three'
import type { Arena } from '../../shared/types.js'
import { paletteFor } from '../../shared/types.js'
import { apocalypse, type ApocalypseFace } from '../../shared/apocalypse.js'
import { randomSeed } from '../../shared/geometry.js'
import { triangulate } from '../../shared/triangulate.js'
import { foundryMaterial, repeat, type Finish } from './foundry.js'
import { Planting } from './landscape.js'

type Skin = [Finish, string]
const skins: Record<string, Skin> = {
  default: ['steel', '#9d816d'],
  box: ['concrete', '#969a9b'],
  frame: ['stripe', '#ffb244'],
  pyramid: ['steel', '#a3afae'],
  Concrete_Pillars: ['concrete', '#a8acb6'],
  Cladding_Weathered: ['plate', '#b9a58f'],
  Black_for_bars_and_awning: ['steel', '#525860'],
  Roof_Tile: ['deck', '#7bafa0'],
  Roof_Tile_Red: ['deck', '#bf8981'],
  Metal_Silver: ['steel', '#c3cccd'],
  Warning_Stripes: ['stripe', '#53dd96'],
  Warning_Stripes_Red: ['stripe', '#ff6148'],
  zero_green: ['plate', '#5acc90'],
  zero_red: ['plate', '#dc6955'],
  zero_guns: ['steel', '#535765'],
  zero_wings: ['steel', '#8b8f95'],
  Green_for_Flag: ['neon', '#39f790'],
  Red_for_Flag: ['neon', '#ff533e'],
  nzone_indicators: ['neon', '#82cce3'],
  'billboard-frame': ['steel', '#717479'],
  'fence-chainlink': ['mesh', '#a2acb5'],
  'fence-barbs': ['mesh', '#88888a'],
  Fencing_Chain_Link: ['mesh', '#939a9e'],
}

// One mesh per finish instead of a draw call for every piece of sheet metal.
// The source polygons and collision surfaces share indices. Windows, seams
// and hazard paint are part of the wall texture, with no duplicate planes.
class Surface {
  positions: number[] = []
  colors: number[] = []
  normals: number[] = []
  uv: number[] = []
  indices: number[] = []
  constructor(
    readonly kind: Finish,
    readonly bothSides: boolean,
  ) {}
  add(face: ApocalypseFace, tint: string) {
    const first = this.positions.length / 3
    const color = new T.Color(tint)
    const [nx, ny, nz] = face.normal
    const horizontal = Math.abs(ny) >= Math.max(Math.abs(nx), Math.abs(nz))
    const scale = repeat[this.kind]
    const side = Math.abs(nx) > Math.abs(nz)
    const flat = this.kind === 'neon' || this.kind === 'sign'
    for (const [i, point] of face.vertices.entries()) {
      const [x, y, z] = point
      this.positions.push(...point)
      const n = face.normals[i]
      this.normals.push(...(n && Math.hypot(...n) > 0.01 ? n : face.normal))
      const shade = flat ? 1 : (ny < -0.7 ? 0.84 : 1) * (0.63 + 0.37 * Math.min(1, y * 0.26))
      this.colors.push(color.r * shade, color.g * shade, color.b * shade)
      if (this.kind === 'sign' && face.uv[i]) this.uv.push(...face.uv[i])
      else if (horizontal) this.uv.push(x / scale, z / scale)
      else this.uv.push((side ? z : x) / scale, y / scale)
    }
    for (const index of triangulate(face)) this.indices.push(first + index)
  }
  mesh(low: boolean) {
    const geo = new T.BufferGeometry()
    for (const [name, values, width] of [
      ['position', this.positions, 3],
      ['normal', this.normals, 3],
      ['color', this.colors, 3],
      ['uv', this.uv, 2],
    ] as const)
      geo.setAttribute(name, new T.Float32BufferAttribute(values, width))
    geo.setIndex(this.indices)
    const object = new T.Mesh(geo, foundryMaterial(this.kind, low, this.bothSides))
    object.name = 'Apocalypse · ' + this.kind
    object.castShadow = this.kind !== 'mesh' && this.kind !== 'neon' && this.kind !== 'sign'
    object.receiveShadow = this.kind !== 'neon' && this.kind !== 'sign'
    return object
  }
}

// The source repeats complete pyramids and awnings. A few materials also
// share a surface with the opposite-facing side of a neighbouring solid.
// Keep each distinct side once, without touching the imported collision data.
type SkinFace = { face: ApocalypseFace; bothSides: boolean }
let visibleFaces: readonly SkinFace[] | undefined
export function apocalypseSkins() {
  if (visibleFaces) return visibleFaces
  const world = apocalypse()
  const seen = new Map<string, SkinFace[]>()
  for (const face of world.faces) {
    const material = world.materials[face.material]
    if (material?.diffuse[3] === 0) continue
    if (face.normal[1] < -0.999 && face.vertices.every((v) => Math.abs(v[1]) < 1e-5)) continue
    const key = face.vertices
      .map((v) => v.join(','))
      .sort()
      .join(';')
    const sides = seen.get(key)
    if (!sides) {
      seen.set(key, [{ face, bothSides: !!material?.noCulling }])
      continue
    }
    // Preserve explicit double-sided indicators except where the source
    // already provided a separate reverse face with a different finish.
    if (sides.length === 2 || sides[0].face.normal.every((v, i) => Math.abs(v - face.normal[i]) < 1e-5))
      continue
    sides[0].bothSides = false
    sides.push({ face, bothSides: false })
  }
  visibleFaces = [...seen.values()].flat()
  return visibleFaces
}

export function apocalypseWorld(root: T.Group, arena: Arena, low: boolean) {
  const w = apocalypse()
  const { map, catalog, rules } = arena
  const surfaces = new Map<string, Surface>()
  const bases: Record<string, Skin> = {}
  for (const [i, id] of rules.teams.entries())
    bases['base-' + (i + 1)] = ['deck', paletteFor(catalog, id).body]
  for (const { face, bothSides } of apocalypseSkins()) {
    const { material: name } = face
    let [kind, color] = bases[name] ?? skins[name] ?? ['steel', '#959fa7']
    if (name.startsWith('billboard-') && name !== 'billboard-frame') {
      // The export layers five rotating adverts on each sign. Keep a single
      // local sign per plane so there is neither network access nor z-fighting.
      kind = 'sign'
      color = '#ffffff'
    }
    if ((name === 'Cladding_Weathered' || name === 'box') && Math.abs(face.normal[1]) < 0.04) {
      const levels = face.vertices.map((v) => v[1])
      const span = Math.max(...levels) - Math.min(...levels)
      if (span >= 5) {
        kind = 'facade'
        color = '#fff5e6'
      }
    }
    const key = bothSides ? kind + '-two-sided' : kind
    let batch = surfaces.get(key)
    if (!batch) surfaces.set(key, (batch = new Surface(kind, bothSides)))
    batch.add(face, color)
  }
  for (const batch of surfaces.values()) root.add(batch.mesh(low))

  // Ground is an unbroken plane at the source datum. A second, much coarser
  // scale of color keeps the damp concrete from repeating across the valley.
  const [width, depth] = map.size
  const surface = new T.PlaneGeometry(width, depth, 80, 80)
  surface.rotateX(-Math.PI / 2)
  const vertices = surface.attributes.position
  const colors = []
  const base = new T.Color('#707785')
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i),
      z = vertices.getZ(i)
    const a =
      0.92 +
      0.123 * Math.cos(x * 0.073 + z * 0.024) +
      0.087 * Math.sin(z * 0.114 - x * 0.027) +
      0.055 * Math.sin(x * 0.55 + z * 0.44)
    colors.push(a * base.r, a * base.g, a * base.b)
    surface.attributes.uv.setXY(i, x / repeat.asphalt, z / repeat.asphalt)
  }
  surface.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  const floor = new T.Mesh(surface, foundryMaterial('asphalt', low))
  floor.name = 'Asphalt yard'
  floor.receiveShadow = true
  root.add(floor)

  const tufts = new Planting(12767)
  const random = randomSeed(978)
  // Short weeds in the cracks at ground level cannot obscure a tank.
  for (const mesh of w.meshes) {
    if (mesh.kind !== 'box' && mesh.kind !== 'pyramid') continue
    const corner = mesh.vertices.find((p) => Math.abs(p[1]) < 0.01)
    if (!corner) continue
    tufts.patch(
      corner[0] + random() - 0.5,
      -0.025,
      corner[2] + random() - 0.5,
      2.2,
      low ? 6 : 17,
      0.34,
      '#b88261',
    )
  }
  tufts.add(root, low)
}
