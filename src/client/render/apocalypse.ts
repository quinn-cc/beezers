import * as T from 'three'
import { apocalypse, type ApocalypseFace } from '../../shared/apocalypse.js'
import { triangulate } from '../../shared/triangulate.js'
import { paletteFor, type Arena } from '../../shared/types.js'
import { isTeamFlagMesh } from './apocalypse-team-flags.js'
import { dressApocalypse, sculptPiers, pyramidTrim } from './apocalypse-dressing.js'
import { ruinedSkyline } from './apocalypse-skyline.js'
import { yardMaterial } from './apocalypse-ground.js'
import { foundryMaterial, repeat, type Finish } from './foundry.js'
import { grainField } from './gpu/finishes.js'

type Skin = [Finish, string]
const skins: Record<string, Skin> = {
  default: ['concrete', '#c0b6cb'],
  frame: ['stripe', '#ffcf79'],
  Black_for_bars_and_awning: ['steel', '#5c5362'],
  Metal_Silver: ['zinc', '#a57e5b'],
  Warning_Stripes: ['stripe', '#63dda9'],
  Warning_Stripes_Red: ['stripe', '#ff735e'],
  zero_green: ['concrete', '#aacbc3'],
  zero_red: ['concrete', '#d0a3a6'],
  zero_guns: ['zinc', '#726574'],
  zero_wings: ['steel', '#8d7580'],
  'billboard-frame': ['steel', '#8d8176'],
  'fence-chainlink': ['mesh', '#c1b2a3'],
  'fence-barbs': ['barbs', '#cab6a5'],
  Fencing_Chain_Link: ['timber', '#988575'],
}

// Measure in the plane of the wall. The export includes angled bridges,
// octagonal silos and pitched roofs. Axis projection would squash the iron
// ribs on diagonals and leave different halves of a bay on adjoining walls.
function wall(face: ApocalypseFace) {
  const [nx, , nz] = face.normal
  const length = Math.hypot(nx, nz) || 1
  const along = (x: number, z: number) => (x * nz - z * nx) / length
  let left = Infinity,
    bottom = Infinity,
    right = -Infinity,
    top = -Infinity
  for (const [x, y, z] of face.vertices) {
    const u = along(x, z)
    left = Math.min(left, u)
    right = Math.max(right, u)
    bottom = Math.min(bottom, y)
    top = Math.max(top, y)
  }
  const [x, , z] = face.vertices[0]
  const bay = Math.round(0.37 * left + 0.27 * (x * nx + z * nz) + bottom * 0.18)
  return { along, left, bottom, width: right - left, height: top - bottom, length, bay }
}
type Wall = ReturnType<typeof wall>

// Identically named materials in the BZW serve different purposes. Map the
// individual pieces of the citadel by group, orientation and proportions.
function finish(name: string, group: string, side: Wall | undefined, up: boolean): Skin {
  if (name.startsWith('billboard-') && name !== 'billboard-frame') return ['sign', '#ffffff']
  if (name === 'pyramid' && side)
    return ['pyramid', side.height >= 12 ? '#fff9ef' : side.height >= 10 ? '#dcecff' : '#ffe5cf']
  if (name === 'box') {
    if (group !== 'all/extracts') return ['steel', '#b7b5ab']
    if (!side) return up ? ['deck', '#c0b6bf'] : ['timber', '#86737d']
    if (side.height <= 2) return ['steel', '#887464']
    // Treat each building consistently across adjacent faces, using
    // the different authored storey heights to distinguish workshops.
    if (side.height < 5) return ['brick', '#e7d5b6']
    if (side.height < 7) return ['steel', '#849699']
    if (side.height < 9) return ['brick', '#d6c5c1']
    if (side.height < 11) return ['concrete', '#c5c4ca']
    if (side.height < 13) return ['truss', '#ddd3c6']
    if (side.height < 16) return ['zinc', '#6e9e94']
    return ['facade', '#f3d2c5']
  }
  if (name === 'Cladding_Weathered') {
    if (!side || side.width < 4) return ['steel', '#a29279']
    if (group === 'all/cage' || side.width < 10) return ['truss', '#f0e3cf']
    return ['facade', '#f4e5d2']
  }
  if (name === 'Concrete_Pillars') {
    if (side && side.height > 3) {
      if (group === 'all/tower' && side.height > 40)
        return side.width >= 5 ? ['truss', '#d8e2db'] : ['steel', '#877365']
      if (group === 'all/HOJ' || group === 'all/cage')
        return side.width >= 5 ? ['truss', '#d3b8b4'] : ['concrete', '#c3b4be']
      if (group === 'all/ricobox') return ['brick', '#ecd7c3']
    }
    if (group === 'all/cage' && (!side || side.height <= 2))
      return side ? ['steel', '#978476'] : ['timber', '#beab98']
    return ['concrete', '#e8e2d8']
  }
  if (name === 'Roof_Tile' || name === 'Roof_Tile_Red') {
    const green = name === 'Roof_Tile'
    if (!up) return ['timber', '#89727b']
    return ['deck', green ? '#a4c6bf' : '#d7adb5']
  }
  return skins[name] ?? ['steel', '#b2b5b2']
}

// Fit whole brick bays and friezes. Each rectangular panel in
// the source is a quad or a pair of triangles sharing these same bounds.
function uv(kind: Finish, group: string, side: Wall | undefined, x: number, y: number, z: number) {
  const scale = repeat[kind]
  if (kind === 'neon')
    return side
      ? [side.along(x, z) / scale, (y - side.bottom) / side.height]
      : [(x - 0.5) / scale, (z - 1) / scale]
  if (!side)
    return kind === 'timber' && group === 'all/cage' ? [z / scale, x / scale] : [x / scale, -z / scale]
  const u = side.along(x, z)
  if (kind === 'pyramid') return [(u - side.left) / side.width, (y - side.bottom) / side.height]
  if (kind === 'stripe') return [u / scale, ((y - side.bottom) * Math.ceil(side.height / 4)) / side.height]
  if (kind === 'facade' || kind === 'truss') {
    const facade = kind === 'facade'
    const columns = Math.max(1, Math.round(side.width / scale))
    const rows = Math.max(1, Math.round(side.height / scale))
    const col = ((u - side.left) * columns) / side.width
    const row = ((y - side.bottom) * rows) / side.height
    // Stagger the brick courses by whole bays. Adjacent triangles
    // on the same wall use the same offset.
    return facade ? [(col + (side.bay & 3)) / 4, (row + ((side.bay >> 2) & 1)) / 2] : [col, row]
  }
  if (kind === 'timber') return [y / scale, u / scale]
  return [u / scale, y / (side.length * scale)]
}

// Paint the underlying brick, stone, planks and metal onto the original faces.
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
  add(face: ApocalypseFace, tint: string, group: string, side: Wall | undefined) {
    const first = this.positions.length / 3
    const color = new T.Color(tint)
    const ny = face.normal[1]
    const flat = this.kind === 'neon' || this.kind === 'sign'
    for (const [i, point] of face.vertices.entries()) {
      const [x, y, z] = point
      this.positions.push(...point)
      const n = face.normals[i]
      this.normals.push(...(n && Math.hypot(...n) > 0.01 ? n : face.normal))
      const shade = flat ? 1 : (ny < -0.7 ? 0.77 : 1) * (0.63 + 0.37 * Math.min(1, y * 0.26))
      this.colors.push(color.r * shade, color.g * shade, color.b * shade)
      if (this.kind === 'sign' && face.uv[i]) this.uv.push(...face.uv[i])
      else this.uv.push(...uv(this.kind, group, side, x, y, z))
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
    object.castShadow = !['mesh', 'barbs', 'neon', 'sign'].includes(this.kind)
    if (object.castShadow) object.userData.trace = this.kind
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

export function apocalypseBatches(arena: Arena) {
  const w = apocalypse()
  const surfaces = new Map<string, Surface>()
  const bases: Record<string, Skin> = {}
  for (const [i, id] of arena.rules.teams.entries())
    bases['base-' + (i + 1)] = ['deck', paletteFor(arena.catalog, id).body]
  for (const { face, bothSides } of apocalypseSkins()) {
    const { material: name } = face
    // The original cloth, seams and poles are handled by the animated pass.
    if (isTeamFlagMesh(face.mesh)) continue
    const group = w.meshes[face.mesh].group
    const side = Math.abs(face.normal[1]) < 0.99 ? wall(face) : undefined
    const [kind, color]: Skin =
      name === 'nzone_indicators'
        ? ['neon', face.vertices[0][0] > 0 ? '#89ffe0' : '#ffac92']
        : (bases[name] ?? finish(name, group, side, face.normal[1] > 0.99))
    const key = bothSides ? kind + '-two-sided' : kind
    let batch = surfaces.get(key)
    if (!batch) surfaces.set(key, (batch = new Surface(kind, bothSides)))
    batch.add(face, color, group, side)
  }
  return surfaces
}

// Break up the repeating paving with windblown ash at the scale of the
// whole courtyard. The original level floor and extents stay intact.
export function millGround(width: number, depth: number) {
  const surface = new T.PlaneGeometry(width, depth, 80, 80)
  surface.rotateX(-Math.PI / 2)
  const vertices = surface.attributes.position
  const colors = []
  const { sample } = grainField(128, 978)
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i),
      z = vertices.getZ(i)
    vertices.setY(i, 0)
    // The floor grid is spaced ten metres apart. Keep the broad pigments
    // several cells wide so a worn patch never follows a triangle boundary.
    const u = 0.91 * x - 0.414 * z,
      v = 0.414 * x + 0.91 * z
    const curl = sample(u / 32 + 12, v / 32 + 53, 128)
    const drift = sample(v / 29 - 17, u / 29 + 74, 128)
    const ash = sample(x / 69 + curl * 0.32, z / 69 + drift * 0.32, 128)
    const damp = sample(u / 39 + 31 + drift * 0.23, v / 39 + 39 + curl * 0.23, 128)
    const dirt = T.MathUtils.smoothstep(damp + ash * 0.28 + curl * 0.15, 0.13, 0.72)
    const light = 0.72 + 0.62 * ash + 0.25 * damp + 0.14 * drift
    colors.push(light + 0.67 * dirt, light - 0.19 * dirt, light - 0.24 * dirt)
    surface.attributes.uv.setXY(i, x / width + 0.5, z / depth + 0.5)
  }
  surface.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  return surface
}

export function apocalypseWorld(root: T.Group, arena: Arena, low: boolean) {
  for (const batch of apocalypseBatches(arena).values()) root.add(batch.mesh(low))
  const slopes = apocalypseSkins()
    .filter(({ face }) => face.material === 'pyramid')
    .map(({ face }) => face)
  root.add(pyramidTrim(slopes, low))
  const floor = new T.Mesh(millGround(...arena.map.size), yardMaterial(...arena.map.size, low))
  floor.name = 'Apocalypse · ash, dirt and walks'
  floor.receiveShadow = true
  root.add(floor)
  dressApocalypse(root, low)
  sculptPiers(root, low)
  root.add(ruinedSkyline(apocalypse().size / 2, low))
}
