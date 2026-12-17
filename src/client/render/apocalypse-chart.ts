import { apocalypse, type ApocalypseFace } from '../../shared/apocalypse.js'
import { HEIGHT } from '../../shared/types.js'

// Bases and gates have their own, always legible markers. The ad boards sit
// outside the boundary and the export also includes nonphysical decoration.
interface Surface {
  face: ApocalypseFace
  low: number
  high: number
}
let surfaces: Surface[] | undefined
export function chartSurfaces() {
  if (surfaces) return surfaces
  const { materials, faces } = apocalypse()
  surfaces = []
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
      face.material.startsWith('billboard-')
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
  return surfaces
}

// The bright outlines show obstacles at the tank's height, including
// pillars underneath the bridges. In a concave wall a cut can cross more
// than two edges. Sort crossings along the intersection line and pair them
// to leave the gaps between wall sections open.
export function chartSection(y: number) {
  const edges: number[] = []
  for (const { face, low, high } of chartSurfaces()) {
    if (low > y || high <= y || face.driveThrough) continue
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

// Batch roof polygons once by height. During play the map moves under the
// existing radar transform, exactly like ordinary obstacles and team bases.
function roofs() {
  const paths = new Map<number, Path2D>()
  for (const { face, high } of chartSurfaces()) {
    if (face.normal[1] <= 0.01) continue
    // Omit the tiny bevels and pin heads that otherwise accumulate into
    // bright specks. The wall cut above still includes their solid sides.
    const v = face.vertices
    let area = 0
    for (let i = 0, j = v.length - 1; i < v.length; j = i++) area += v[i][0] * v[j][2] - v[j][0] * v[i][2]
    if (Math.abs(area) < 10) continue
    const level = Math.round(high)
    let path = paths.get(level)
    if (!path) paths.set(level, (path = new Path2D()))
    path.moveTo(v[0][0], v[0][2])
    for (let i = 1; i < v.length; i++) path.lineTo(v[i][0], v[i][2])
    path.closePath()
  }
  return [...paths].sort(([a], [b]) => a - b)
}
let layers: ReturnType<typeof roofs> | undefined
const slices = new Map<number, Path2D>()
export function drawApocalypseRadar(c: CanvasRenderingContext2D, height: number, k: number) {
  layers ??= roofs()
  c.save()
  c.lineWidth = 0.55 / k
  c.lineJoin = 'round'
  for (const [level, path] of layers) {
    const below = level < height - 0.25
    c.fillStyle = below ? '#5e858957' : level < 22 ? '#61838791' : level <= 31 ? '#7c9e9fa6' : '#97b3afa8'
    c.strokeStyle = below ? '#92bcbc39' : '#bddbd454'
    c.fill(path)
    if (k > 0.27) c.stroke(path)
  }
  // One cut per whole unit of height, shared across jumps and respawns.
  const slice = Math.max(1, Math.min(Math.round(height + HEIGHT / 2), layers.at(-1)![0] + 1))
  let walls = slices.get(slice)
  if (!walls) {
    const edges = chartSection(slice)
    walls = new Path2D()
    for (let i = 0; i < edges.length; i += 4) {
      walls.moveTo(edges[i], edges[i + 1])
      walls.lineTo(edges[i + 2], edges[i + 3])
    }
    slices.set(slice, walls)
  }
  c.lineWidth = 1 / k
  c.strokeStyle = '#ceece2d9'
  c.stroke(walls)
  c.restore()
}
