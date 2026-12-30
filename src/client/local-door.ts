import { launchDoor, type Door } from '../shared/door.js'
import { insideCover } from '../shared/motion.js'
import { HZ, type Arena, type GameEvent, type Pilot, type ViewPose } from '../shared/types.js'

interface Press {
  request: number
  flag: string
  placement?: number
  born: number
  // A second press hides the ring while the host decides the landing.
  path?: Door
}

// Portals are independent of the gun's reload slots. Keep the driver's clock
// across confirmation, even if the next press precedes the first reply.
export class LocalDoor {
  private press?: Press
  private sounded = new Map<number, string>()
  constructor(private arena: Arena) {}
  // The other slot can change while the portal is in flight or before its
  // launch is acknowledged. Track the power that actually opened it.
  private doorId(id: string) {
    const flag = this.arena.catalog.flags[id]
    return flag?.components?.find((part) => part.use?.kind === 'door' && part.use === flag.use)?.id ?? id
  }
  reset() {
    this.press = undefined
    this.sounded.clear()
  }
  start(p: Pilot, view: ViewPose, tick: number, request: number, now: number, emit: (e: GameEvent) => void) {
    const use = this.arena.catalog.flags[p.flag]?.use
    if (use?.kind !== 'door') return false
    this.draw(p, tick, now)
    const open = !p.door || tick >= p.door.expires
    if (open && (insideCover(p, this.arena) || this.sounded.size >= 96)) return false
    const path = open ? launchDoor(this.arena, p, use, tick, view) : undefined
    const flag = this.doorId(p.flag)
    this.press = { request, flag, placement: p.placement, born: now, path }
    if (path) {
      this.sounded.set(request, flag)
      emit({ kind: 'door', ...path.from, who: p.id, team: p.team, info: p.flag, request })
    }
    return true
  }
  finishTap(p: Pilot, view: ViewPose) {
    const press = this.press
    const use = this.arena.catalog.flags[p.flag]?.use
    if (press?.path && press.flag === this.doorId(p.flag) && use?.kind === 'door')
      press.path = launchDoor(this.arena, p, use, press.path.start, view)
  }
  receive(p: Pilot, events: GameEvent[]) {
    if (this.sounded.size) {
      events = events.filter((e) => {
        if (e.kind !== 'door' || e.who !== p.id || e.info === 'blocked') return true
        // Earlier hosts echo only the ability name and the pilot's sequence.
        const id = this.doorId(e.info ?? '')
        const request = e.request ?? [...this.sounded].find(([n, flag]) => n <= p.seq && id === flag)?.[0]
        if (!request || this.sounded.get(request) !== id) return true
        this.sounded.delete(request)
        return false
      })
      for (const request of this.sounded.keys()) if (request <= p.seq) this.sounded.delete(request)
    }
    const press = this.press
    if (press && (!p.hp || this.doorId(p.flag) !== press.flag || p.placement !== press.placement))
      this.reset()
    else if (press && p.seq >= press.request) {
      if (press.path && p.door) press.path = p.door
      else this.press = undefined
    }
    return events
  }
  draw(p: Pilot, tick: number, now: number) {
    const press = this.press
    if (!press || this.doorId(p.flag) !== press.flag) return
    const { path } = press
    const age = Math.max(0, ((now - press.born) * HZ) / 1000)
    if (!path || age >= path.expires - path.start) {
      delete p.door
      return
    }
    // HUD time uses the latest host tick. Mesh, light and radar share the
    // presentation clock. Translate the same age without editing a snapshot.
    const start = tick - age
    p.door = { ...path, start, expires: start + (path.expires - path.start) }
    if (path.blockedAt !== undefined) p.door.blockedAt = start + (path.blockedAt - path.start)
  }
}
