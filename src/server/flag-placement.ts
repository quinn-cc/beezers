import { clear, dist, distanceTo, support, TAU } from '../shared/geometry.js'
import { halfGate, overBase } from '../shared/layout.js'
import { warpHeight } from '../shared/flag-flight.js'
import { alive, CONTACT_RADIUS, HEIGHT, LENGTH, type Pickup, type Position } from '../shared/types.js'
import type { State } from './state.js'

// Leave enough space to approach and turn in any direction, including
// when the long edge of the hull swings toward a wall.
const clearance = Math.hypot(LENGTH / 2, CONTACT_RADIUS)

// The site ID still controls the pool, cooldown and altitude. Spread ground
// flags across the map. Sample raised landings around any authored anchor on
// the same level, so a thin bridge is not outcompeted by the open ground.
export function scatterPickup(s: State, item: Pickup, previous: Position = item) {
  const { map, frame, pickupRandom: random } = s
  const site = map.pickups[item.id]
  if (site.fixed) return
  const [width, depth] = map.size
  const y = site.floor ?? 0
  const decks = y ? map.pickups.filter((p) => !p.fixed && p.floor === y) : []
  const distance = Math.min(width, depth) * 0.2
  const spacing = Math.min(18, Math.max(6, Math.sqrt((width * depth) / map.pickups.length) * 0.25))
  // Narrow decks may not have room for the first choice of spacing.
  // Always keep the last valid position if a fully blocked map has no room.
  for (let i = 0; i < 72; i++) {
    let x: number, z: number
    if (decks.length) {
      const deck = decks[Math.floor(random() * decks.length)]
      const angle = random() * TAU
      const radius = (i < 24 ? 30 : i < 48 ? 14 : 6) * Math.sqrt(random())
      x = deck.at[0] + Math.cos(angle) * radius
      z = deck.at[1] + Math.sin(angle) * radius
    } else {
      x = (random() - 0.5) * (width - 2 * LENGTH)
      z = (random() - 0.5) * (depth - 2 * LENGTH)
    }
    const p = { x, y, z }
    const separation = i < 32 ? spacing : 6
    if (
      dist(previous, p) < (i < 36 ? distance : 6) ||
      frame.pickups.some((q) => q !== item && dist(q, p) < separation) ||
      frame.pilots.some((t) => alive(t) && dist(t, p) < 9) ||
      frame.teamFlags.some((t) => dist(t, p) < 7) ||
      map.bases.some((_, index) => overBase(map, index, p, 3)) ||
      map.gates.some((pair) => pair.some((g) => distanceTo(p, g.at) < halfGate(g) + 3)) ||
      map.pads.some((pad) => distanceTo(p, pad.at) < pad.radius + 2.5) ||
      !clear(map, p, clearance, warpHeight + HEIGHT) ||
      Math.abs(support(map, p) - y) > 0.001
    )
      continue
    if (
      y &&
      ![-1, 1].every((dx) =>
        [-1, 1].every(
          (dz) =>
            Math.abs(support(map, { x: x + dx * CONTACT_RADIUS, y, z: z + dz * CONTACT_RADIUS }) - y) < 0.01,
        ),
      )
    )
      continue
    Object.assign(item, p)
    return
  }
}
