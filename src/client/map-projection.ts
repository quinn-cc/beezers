import { DEG, rotate } from '../shared/geometry.js'
import type { Layout, Point } from '../shared/content.js'

// Both the live SVG markers and the detailed Apocalypse cutaway use this
// projection into the same 280 by 168 view box.
export function mapProjection(span: number, surface?: Layout['surface']) {
  const angle = -25 * DEG
  const scale = 185 / span
  // Leave headroom for the floating platforms above the back of the map.
  const offset = surface === 'apocalypse' ? 12 : 0
  const projection = (x: number, z: number, y = 0): Point => {
    const r = rotate(x, z, angle)
    return [r.x * scale, (r.z * 0.52 - y) * scale + offset]
  }
  return { projection, angle, scale, offset }
}
