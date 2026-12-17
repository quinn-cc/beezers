import { byScore, newPilot } from '../shared/pilots.js'
import type { Arena, Pilot } from '../shared/types.js'
import { basePosition } from '../shared/layout.js'
import { playableSides } from '../shared/teams.js'

// Clients choose locally from the same roster and frame as the HUD. A
// manual selection follows the driver's ID, even through a knockout.
export class ObserverCamera {
  private pinned = ''
  private empty?: Pilot
  get followingLeader() {
    return !this.pinned
  }
  select(id = '') {
    this.pinned = id
  }
  target(pilots: Pilot[]): Pilot | undefined {
    if (this.pinned) {
      const driver = pilots.find((p) => p.id === this.pinned)
      if (driver) return driver
      this.pinned = ''
    }
    let best: Pilot | undefined
    for (const p of pilots) if (!best || byScore(p, best) < 0) best = p
    return best
  }
  // A view origin only. An empty arena can render before anyone joins
  // without adding an avatar to the world, network or scoreboard.
  overview({ map, rules }: Arena) {
    if (!this.empty) {
      const origin = basePosition(map, 0)
      origin.y += Math.max(...map.size) * 0.12
      this.empty = newPilot(origin, '', '', playableSides(rules)[0], '')
      this.empty.hp = 1
      this.empty.yaw = Math.atan2(-origin.x, origin.z)
    }
    return this.empty
  }
}
