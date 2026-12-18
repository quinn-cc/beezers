import { Box3, Plane, Triangle, Vector3 } from 'three'

type Face = Vector3[]
type Cover = { bounds: Box3; edges: Plane[] }
const tolerance = 1e-7

// Remove a convex footprint. At each edge the outside fragment is finished,
// and only the inside fragment can intersect the next clipping plane.
function subtract(source: Face, mask: Cover, result: Face[]) {
  let inside = source
  const start = result.length
  for (const edge of mask.edges) {
    const distances = inside.map((point) => edge.distanceToPoint(point))
    if (distances.every((d) => d <= tolerance)) {
      // Tangent or disjoint. Keep the original vertices and triangulation.
      result.length = start
      result.push(source)
      return
    }
    if (distances.every((d) => d >= -tolerance)) continue
    const keep: Face = [],
      outside: Face = []
    for (let i = 0; i < inside.length; i++) {
      const j = (i + 1) % inside.length
      const a = distances[i],
        b = distances[j]
      if (a >= -tolerance) keep.push(inside[i])
      if (a <= tolerance) outside.push(inside[i])
      if ((a < -tolerance && b > tolerance) || (a > tolerance && b < -tolerance)) {
        const p = inside[i].clone().lerp(inside[j], a / (a - b))
        keep.push(p)
        outside.push(p)
      }
    }
    if (outside.length >= 3) result.push(outside)
    inside = keep
  }
}

// Level authors connect overlapping blocks at exactly the same elevation.
// Emit a single skin for each outward-facing plane. This is a load-time
// operation on the large structural faces, never on individual decorations.
export class FaceCoverage {
  private byPlane = new Map<string, Cover[]>()
  cover(face: Face) {
    const normal = Triangle.getNormal(face[0], face[1], face[2], new Vector3())
    const key = [...normal.toArray(), normal.dot(face[0])].map((v) => Math.round(v * 1e6)).join('/')
    const bounds = new Box3().setFromPoints(face).expandByScalar(tolerance)
    const covers = this.byPlane.get(key) ?? []
    const hits = covers.filter((c) => c.bounds.intersectsBox(bounds))
    const edges = face.map((p, i) => {
      const forward = face[(i + 1) % face.length].clone().sub(p)
      return new Plane().setFromNormalAndCoplanarPoint(normal.clone().cross(forward).normalize(), p)
    })
    covers.push({ bounds, edges })
    this.byPlane.set(key, covers)
    if (!hits.length) return
    return (polygon: Face) => {
      let fragments = [polygon]
      for (const mask of hits) {
        const next: Face[] = []
        for (const fragment of fragments) subtract(fragment, mask, next)
        fragments = next
        if (fragments.length === 0) break
      }
      return fragments
    }
  }
}
