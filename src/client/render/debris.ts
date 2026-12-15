import type { Position } from '../../shared/types.js'

// Never put the cockpit inside a cosmetic piece. Use the whole piece's
// bounding radius so a large plate cannot intersect the near plane while
// its pivot is clear. Keep flight, collisions and the camera independent.
export function debrisScale(eye: Position | undefined, center: Position, radius: number) {
  if (!eye) return 1
  const d2 = (eye.x - center.x) ** 2 + (eye.y - center.y) ** 2 + (eye.z - center.z) ** 2
  if (d2 >= (radius + 2.05) ** 2) return 1
  if (d2 <= (radius + 0.76) ** 2) return 0
  const t = (Math.sqrt(d2) - radius - 0.76) / (2.05 - 0.76)
  return t * t * (3 - 2 * t)
}
