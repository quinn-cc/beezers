import * as THREE from 'three'
import type { Model, Part } from '../../shared/content.js'

// Distance between ground impressions is set by the detailed track even
// when the visible mesh switches to the cheaper level of detail.
export function beltPath([width, h, d]: Part['size']) {
  const r = (h - 0.11) * 0.5,
    straight = d - h,
    length = straight * 2 + Math.PI * r * 2
  const links = 58
  return { width, r, straight, length, links, pitch: length / links }
}

// One continuous casing, including both end caps. Full drums sunk into a
// box put half of each drum face at exactly the depth of the side plate.
export function trackCore(width: number, height: number, straight: number, detail: number) {
  const profile = new THREE.Shape()
  const r = height / 2,
    half = straight / 2
  profile.absarc(-half, 0, r, Math.PI / 2, (3 * Math.PI) / 2, false)
  profile.absarc(half, 0, r, -Math.PI / 2, Math.PI / 2, false)
  return new THREE.ExtrudeGeometry(profile, { depth: width, bevelEnabled: false, curveSegments: detail })
    .translate(0, 0, -width / 2)
    .rotateY(-Math.PI / 2)
}

export interface Shoe {
  x: number
  z: number
  width: number
  pitch: number
  trailing: number
}
export function contactShoes(model: Model) {
  const shoes: Shoe[] = []
  for (const { shape, at, size, mirror } of model.parts) {
    if (shape !== 'tracks') continue
    const { width, straight, pitch } = beltPath(size)
    for (const side of mirror ? [-1, 1] : [1])
      shoes.push({ x: at[0] * side, z: at[2], width, pitch, trailing: straight * 0.5 })
  }
  return shoes
}
