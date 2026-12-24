import { inflateSync, strFromU8, strToU8 } from 'fflate'
import stock from './maps/apocalypse.json' with { type: 'json' }

// One source unit is one game unit. The conversion (x, y, z) -> (x, z, -y)
// preserves handedness, so both collision and drawing use the authored winding.
export type ApocalypsePoint = [number, number, number]
type UV = [number, number]
type Color = [number, number, number, number]
type Matrix = [number, number, number, number, number, number, number, number, number, number, number, number]
type Kind = 'mesh' | 'box' | 'pyramid' | 'base' | 'frame' | 'draw'
export interface ApocalypseMaterial {
  name: string
  diffuse: Color
  ambient: Color
  specular: Color
  emission?: Color
  alphaThreshold?: number
  shininess: number
  texture: string
  textureMatrix: string
  dynamicColor: string
  noLighting: boolean
  noCulling: boolean
  noRadar: boolean
  noShadow: boolean
  noSorting: boolean
  groupAlpha: boolean
}
interface Placement {
  position: ApocalypsePoint
  /** Local half-depth, full height, half-width. Position is the bottom center. */
  size: ApocalypsePoint
  /** Degrees around +Y. */
  rotation: number
}
export interface ApocalypseGate extends Placement {
  name: string
  border: number
  front: string
  back: string
}
export interface ApocalypseBase extends Placement {
  color: 1 | 2 | 3 | 4
}
export interface ApocalypseZone extends Placement {
  safety: number[]
}
export interface ApocalypseFace {
  mesh: number
  kind: Kind
  vertices: ApocalypsePoint[]
  normal: ApocalypsePoint
  normals: ApocalypsePoint[]
  uv: UV[]
  material: string
  driveThrough: boolean
  shootThrough: boolean
  ricochet: boolean
  physics: string
  driver: ApocalypsePoint
}
export interface ApocalypseMesh {
  group: string
  line: number
  kind: Kind
  vertices: ApocalypsePoint[]
  inside: ApocalypsePoint[]
  faces: ApocalypseFace[]
}
interface WorldInfo {
  size: number
  materials: Record<string, ApocalypseMaterial>
  textureMatrices: Record<string, Record<string, number[]>>
  dynamicColors: Record<string, number[]>
  drivers: Record<string, ApocalypsePoint>
  bases: ApocalypseBase[]
  gates: ApocalypseGate[]
  zones: ApocalypseZone[]
}
export interface ApocalypseWorld extends WorldInfo {
  meshes: ApocalypseMesh[]
  faces: ApocalypseFace[]
}
export interface SurfaceTemplate {
  kind: Kind
  definition: string
  line: number
  vertices: ApocalypsePoint[]
  normals: ApocalypsePoint[]
  uv: UV[]
  inside: ApocalypsePoint[]
  faces: [
    vertices: number[],
    normals: number[],
    uv: number[],
    material: string,
    flags: number,
    physics: string,
  ][]
}
export interface SurfaceInstance {
  template: number
  group: string
  transform: Matrix
  normalTransform: Matrix
  material: string
  swaps: Record<string, string>
  flags: number
  physics: string
}
export interface PackedApocalypse extends WorldInfo {
  templates: SurfaceTemplate[]
  instances: SurfaceInstance[]
}
function point([x, y, z]: ApocalypsePoint, m: Matrix): ApocalypsePoint {
  return [
    m[0] * x + m[1] * y + m[2] * z + m[3],
    m[4] * x + m[5] * y + m[6] * z + m[7],
    m[8] * x + m[9] * y + m[10] * z + m[11],
  ]
}
function unit([x, y, z]: ApocalypsePoint): ApocalypsePoint {
  const length = Math.hypot(x, y, z) || 1
  return [x / length, y / length, z / length]
}
function faceNormal(vertices: ApocalypsePoint[]): ApocalypsePoint {
  // Area-weighted polygon normal, including faces with collinear corners.
  let x = 0,
    y = 0,
    z = 0
  let last = vertices[vertices.length - 1]
  for (const p of vertices) {
    x += (last[1] - p[1]) * (last[2] + p[2])
    y += (last[2] - p[2]) * (last[0] + p[0])
    z += (last[0] - p[0]) * (last[1] + p[1])
    last = p
  }
  return unit([x, y, z])
}
export function expandApocalypse({ templates, instances, ...info }: PackedApocalypse): ApocalypseWorld {
  const meshes: ApocalypseMesh[] = []
  const faces: ApocalypseFace[] = []
  const still: ApocalypsePoint = [0, 0, 0]
  for (const instance of instances) {
    const template = templates[instance.template]
    const { line, kind } = template
    const vertices = template.vertices.map((p) => point(p, instance.transform))
    const normals = template.normals.map((p) => unit(point(p, instance.normalTransform)))
    const inside = template.inside.map((p) => point(p, instance.transform))
    const mesh: ApocalypseMesh = { line, group: instance.group, kind, vertices, inside, faces: [] }
    for (const [indices, normalIds, uv, mat, mask, driver] of template.faces) {
      const corners = indices.map((i) => vertices[i])
      const flags = mask | instance.flags
      const physics = driver && (instance.physics || driver)
      const face: ApocalypseFace = {
        mesh: meshes.length,
        kind,
        vertices: corners,
        normal: faceNormal(corners),
        normals: normalIds.map((i) => normals[i]),
        uv: uv.map((i) => template.uv[i]),
        material: instance.material || instance.swaps[mat] || mat,
        driveThrough: !!(flags & 1),
        shootThrough: !!(flags & 2),
        ricochet: !!(flags & 4),
        physics,
        driver: info.drivers[physics] ?? still,
      }
      mesh.faces.push(face)
      faces.push(face)
    }
    meshes.push(mesh)
  }
  return { ...info, meshes, faces }
}
let cached: ApocalypseWorld | undefined
export function apocalypse(): ApocalypseWorld {
  if (cached) return cached
  const bytes = strToU8(atob(stock.packed), true)
  cached = expandApocalypse(JSON.parse(strFromU8(inflateSync(bytes))) as PackedApocalypse)
  return cached
}
