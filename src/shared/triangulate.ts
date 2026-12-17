import { Earcut } from 'three/src/extras/Earcut.js'
import type { ApocalypseFace } from './apocalypse.js'

const cache = new WeakMap<ApocalypseFace, number[]>()

// Project along the dominant normal, keeping both coordinates in cyclic
// order. Earcut returns positive projected area. Reverse it on negative
// faces so the renderer and the simulation share the same outward winding.
export function triangulate(face: ApocalypseFace): number[] {
  const cached = cache.get(face)
  if (cached) return cached
  const { vertices, normal } = face
  if (vertices.length === 3) {
    const indices = [0, 1, 2]
    cache.set(face, indices)
    return indices
  }
  let axis = 0
  if (Math.abs(normal[1]) > Math.abs(normal[axis])) axis = 1
  if (Math.abs(normal[2]) > Math.abs(normal[axis])) axis = 2
  const u = (axis + 1) % 3,
    v = (axis + 2) % 3
  const flat: number[] = []
  for (const point of vertices) flat.push(point[u], point[v])
  const indices = Earcut.triangulate(flat)
  if (normal[axis] < 0)
    for (let i = 0; i < indices.length; i += 3) {
      const save = indices[i]
      indices[i] = indices[i + 1]
      indices[i + 1] = save
    }
  cache.set(face, indices)
  return indices
}
