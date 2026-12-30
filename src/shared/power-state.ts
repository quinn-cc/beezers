import type { Arena, Pilot, PowerState } from './types.js'
import { pairKey, powerState, syncPair } from './flag-pairs.js'
import { fitShotSlots } from './launch.js'
import { refit } from './motion.js'

// Host and local prediction make the same one-step transition. Never pass
// through a full-size, unarmed tank between two valid loadouts.
export function setPowers(p: Pilot, arena: Arena, first?: PowerState, last?: PowerState) {
  const { flags } = arena.catalog
  const before = flags[p.flag]
  if (first && last) {
    p.pair = [powerState(first), powerState(last)]
    p.flag = pairKey(first.flag, last.flag)
    syncPair(p)
  } else {
    delete p.pair
    if (first) Object.assign(p, powerState(first))
    else {
      p.flag = ''
      p.shield = p.duration = p.repair = p.charges = 0
    }
  }
  const after = flags[p.flag]
  if (after?.use?.kind !== 'door') delete p.door
  if (!after?.shot.seek) p.lock = ''
  if (after?.chassis.onHit !== 'vanish') p.hidden = 0
  fitShotSlots(p, arena)
  refit(p, arena.map, before?.motion, after?.motion)
}

export function removePower(p: Pilot, arena: Arena, id: string) {
  if (p.pair) {
    const [a, b] = p.pair
    if (a.flag === id || b.flag === id) setPowers(p, arena, a.flag === id ? b : a)
  } else if (p.flag === id) setPowers(p, arena)
}
