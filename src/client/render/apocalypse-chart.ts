import { radarInk, wallInk } from './radar-ink.js'
import { worldMesh } from '../../shared/world-mesh.js'
import type { ApocalypseFace } from '../../shared/apocalypse.js'
import { meshFloorNormal, minDriveNormal } from '../../shared/slopes.js'
import { HEIGHT } from '../../shared/types.js'

// Bases and gates have their own, always legible markers. The ad boards sit
// outside the boundary and the export also includes nonphysical decoration.
interface Surface {
  face: ApocalypseFace
  low: number
  high: number
}
const charts = new Map<string, Surface[]>()
export function chartSurfaces(surface = 'apocalypse') {
  const cached = charts.get(surface)
  if (cached) return cached
  const { materials, faces } = worldMesh(surface)
  const surfaces: Surface[] = []
  for (const face of faces) {
    const m = materials[face.material]
    if (
      face.kind === 'draw' ||
      face.kind === 'frame' ||
      face.kind === 'base' ||
      (face.driveThrough && face.shootThrough) ||
      m.noRadar ||
      m.dynamicColor ||
      m.diffuse[3] < 1 ||
      (surface === 'apocalypse' && face.material.startsWith('billboard-'))
    )
      continue
    let low = Infinity,
      high = -Infinity
    for (const [, y] of face.vertices) {
      low = Math.min(low, y)
      high = Math.max(high, y)
    }
    surfaces.push({ face, low, high })
  }
  charts.set(surface, surfaces)
  return surfaces
}

// The bright outlines show obstacles at the tank's height, including
// pillars underneath the bridges. In a concave wall a cut can cross more
// than two edges. Sort crossings along the intersection line and pair them
// to leave the gaps between wall sections open.
export function chartSection(y: number, minUp = minDriveNormal(), surface = 'apocalypse') {
  const edges: number[] = []
  const climbable = Math.max(meshFloorNormal, minUp)
  for (const { face, low, high } of chartSurfaces(surface)) {
    if (low > y || high <= y || face.driveThrough || face.normal[1] >= climbable) continue
    const hits: [number, number][] = []
    let a = face.vertices[face.vertices.length - 1]
    for (const b of face.vertices) {
      if (a[1] > y !== b[1] > y) {
        const t = (y - a[1]) / (b[1] - a[1])
        hits.push([a[0] + t * (b[0] - a[0]), a[2] + t * (b[2] - a[2])])
      }
      a = b
    }
    if (hits.length > 2) {
      const axis = Math.abs(face.normal[0]) > Math.abs(face.normal[2]) ? 1 : 0
      hits.sort((a, b) => a[axis] - b[axis])
    }
    for (const [x, z] of hits) edges.push(x, z)
  }
  return edges
}

// Point uphill, opposite the horizontal component of the face normal.
// The projected area scales the chevron to fit both large and small ridges.
type ChartPath = Pick<Path2D, 'moveTo' | 'lineTo' | 'closePath'>
export interface ChartPen {
  createPath?(): ChartPath
  save(): void
  restore(): void
  lineWidth: number
  lineJoin: CanvasLineJoin
  strokeStyle: CanvasRenderingContext2D['strokeStyle']
  fillStyle: CanvasRenderingContext2D['fillStyle']
  stroke(path?: ChartPath): void
  fill(path?: ChartPath): void
}

function arrow(path: ChartPath, face: ApocalypseFace, area: number) {
  let x = 0,
    z = 0
  for (const v of face.vertices) {
    x += v[0]
    z += v[2]
  }
  x /= face.vertices.length
  z /= face.vertices.length
  const [nx, , nz] = face.normal
  const scale = (Math.sqrt(Math.abs(area) * 0.5) * 0.24) / Math.hypot(nx, nz)
  const dx = nx * scale,
    dz = nz * scale
  path.moveTo(x + dx - dz, z + dz + dx)
  path.lineTo(x - dx, z - dz)
  path.lineTo(x + dx + dz, z + dz - dx)
}

// Batch roof polygons once by height. During play the map moves under the
// existing radar transform, exactly like ordinary obstacles and team bases.
function roofs(surface: string, minUp: number, pathFor: () => ChartPath) {
  const paths = new Map<number, { roof: ChartPath; ramps?: ChartPath; arrows?: ChartPath }>()
  const climbable = Math.max(meshFloorNormal, minUp)
  for (const { face, high } of chartSurfaces(surface)) {
    if (face.normal[1] <= 0.01) continue
    // Omit the tiny bevels and pin heads that otherwise accumulate into
    // bright specks. The wall cut above still includes their solid sides.
    const v = face.vertices
    let area = 0
    for (let i = 0, j = v.length - 1; i < v.length; j = i++) area += v[i][0] * v[j][2] - v[j][0] * v[i][2]
    if (Math.abs(area) < 10) continue
    const level = Math.round(high)
    let layer = paths.get(level)
    if (!layer) paths.set(level, (layer = { roof: pathFor() }))
    let path = layer.roof
    if (!face.driveThrough && face.normal[1] >= climbable && face.normal[1] < 1 - 1e-6) {
      path = layer.ramps ??= pathFor()
      arrow((layer.arrows ??= pathFor()), face, area)
    }
    path.moveTo(v[0][0], v[0][2])
    for (let i = 1; i < v.length; i++) path.lineTo(v[i][0], v[i][2])
    path.closePath()
  }
  return [...paths].sort(([a], [b]) => a - b)
}
let layers: ReturnType<typeof roofs> | undefined
let highest = 1
let lastLimit: number
let lastSurface: string
const slices = new Map<number, ChartPath>()
const canvasPath = () => new Path2D()
let lastPen: ChartPen['createPath']
export function drawApocalypseRadar(
  c: ChartPen,
  height: number,
  k: number,
  minUp = minDriveNormal(),
  surface = 'apocalypse',
) {
  const pathFor = c.createPath ?? canvasPath
  if (!layers || surface !== lastSurface || minUp !== lastLimit || pathFor !== lastPen) {
    lastPen = pathFor
    lastSurface = surface
    layers = roofs(surface, minUp, pathFor)
    highest = chartSurfaces(surface).reduce((v, s) => Math.max(v, Math.ceil(s.high) + 1), 1)
    slices.clear()
    lastLimit = minUp
  }
  c.save()
  c.lineWidth = 0.55 / k
  c.lineJoin = 'round'
  for (const [level, { roof, ramps, arrows }] of layers) {
    const above = height - level
    c.fillStyle = (level < 22 ? radarInk.low : level <= 31 ? radarInk.high : radarInk.tower)(above)
    c.strokeStyle = radarInk.rim(above)
    c.fill(roof)
    if (k > 0.27) c.stroke(roof)
    if (ramps && arrows) {
      c.fillStyle = radarInk.ramp(above)
      c.fill(ramps)
      c.lineWidth = 1 / k
      c.strokeStyle = radarInk.arrows(above)
      c.stroke(arrows)
      c.lineWidth = 0.55 / k
    }
  }
  const cut = Math.max(1, Math.min(height + Math.round(HEIGHT / 2), highest))
  const below = Math.floor(cut)
  c.lineWidth = 1 / k
  for (let slice = below; slice <= below + 1; slice++) {
    const weight = 1 - Math.abs(slice - cut)
    if (weight < 1 / 256) continue
    let walls = slices.get(slice)
    if (!walls) {
      const edges = chartSection(slice, minUp, surface)
      walls = pathFor()
      for (let i = 0; i < edges.length; i += 4) {
        walls.moveTo(edges[i], edges[i + 1])
        walls.lineTo(edges[i + 2], edges[i + 3])
      }
      slices.set(slice, walls)
    }
    c.strokeStyle = wallInk(weight)
    c.stroke(walls)
  }
  c.restore()
}
