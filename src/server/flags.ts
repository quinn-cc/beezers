import type { Flag } from '../shared/content.js'
import { fitShotSlots } from '../shared/launch.js'
import { airTime, warpHeight } from '../shared/flag-flight.js'
import { clear, dist, support, TAU } from '../shared/geometry.js'
import { tickDown, refit, insideCover } from '../shared/motion.js'
import { canGrab, grabReach } from '../shared/vision.js'
import {
  alive,
  at,
  enabledFlags,
  HEIGHT,
  CONTACT_RADIUS,
  HZ,
  type Pilot,
  type Pickup,
} from '../shared/types.js'
import type { State } from './state.js'
import { scatterPickup } from './flag-placement.js'

type Power = Pickup & { flag: string }

export class Flags {
  // A released flag can be collected by anyone else once its delay ends.
  // The previous holder has to leave its radius first. Keep this private.
  private released = new WeakMap<Pickup, Pilot>()
  // A regular pad starts a new arrival while its collected power is
  // being carried. Keep the two distinct in /flag show and /flag reset.
  private serial = 0
  private carries = new WeakMap<Pilot, { id: number; grabs: number }>()
  private uses = new WeakMap<Pickup, number>()
  // A single-shot point flag reserves its pad while held or dropped. Only
  // spending the shot or losing the loose flag starts its next arrival.
  private reserved = new WeakMap<Pilot | Pickup, Power>()
  readonly lifted: Power[] = []
  readonly enabled: Flag[]
  readonly sets: Flag[][]
  constructor(private readonly s: State) {
    this.enabled = enabledFlags(s)
    this.sets = s.map.pickups.map((site) =>
      site.pool ? this.enabled.filter((f) => site.pool!.includes(f.id)) : this.enabled,
    )
  }
  // Place each effect at a compatible site before allowing duplicates.
  // An augmenting path can move a flexible flag to free a restricted site.
  private distribution() {
    const allocation = new Map<number, Flag>()
    if (!this.s.map.balancedPickups) return allocation
    const shuffle = <T>(values: T[]) => {
      for (let i = values.length - 1; i > 0; i--) {
        const j = Math.floor(this.s.random() * (i + 1))
        ;[values[i], values[j]] = [values[j], values[i]]
      }
      return values
    }
    const allowed = new Map(
      this.enabled.map((f) => [f, shuffle(this.sets.flatMap((set, i) => (set.includes(f) ? [i] : [])))]),
    )
    const place = (flag: Flag, visited: Set<number>): boolean => {
      for (const id of allowed.get(flag) ?? []) {
        if (visited.has(id)) continue
        visited.add(id)
        const prior = allocation.get(id)
        if (prior && !place(prior, visited)) continue
        allocation.set(id, flag)
        return true
      }
      return false
    }
    for (const f of shuffle([...this.enabled]).sort((a, b) => Number(a.sticky) - Number(b.sticky)))
      place(f, new Set())
    return allocation
  }
  reset() {
    const { frame, map } = this.s
    const previous = new Map([...frame.pickups, ...this.lifted].map((p) => [p.id, p]))
    this.lifted.length = 0
    this.carries = new WeakMap()
    this.reserved = new WeakMap()
    frame.pickups = []
    const selected = this.distribution()
    this.sets.forEach((set, id) => {
      if (set.length)
        frame.pickups.push({
          ...at(map.pickups[id].at, map.pickups[id].floor),
          id,
          flag: (selected.get(id) ?? this.s.choose(set)).id,
          cooldown: 0,
        })
    })
    if (map.respawnSpread === 'world') {
      for (const item of frame.pickups) scatterPickup(this.s, item, previous.get(item.id))
    }
  }
  lift() {
    const { frame } = this.s
    for (const p of frame.pilots) if (p.flag) this.clear(p)
    for (const item of [...frame.pickups]) if (item.expires !== undefined) this.recycle(item)
    this.lifted.push(...frame.pickups.filter((item) => item.expires === undefined))
    frame.pickups = []
  }
  heldId(holder: Pilot) {
    return this.reserved.get(holder)?.id ?? this.carries.get(holder)?.id
  }
  // Administrative resets and successful votes bypass a pad's wait. A
  // released copy goes away, while its original slot gets a new landing.
  resetMatching(matches: (item: Power) => boolean) {
    const { frame } = this.s
    const raised = this.lifted.filter(matches)
    for (const item of raised) {
      this.lifted.splice(this.lifted.indexOf(item), 1)
      frame.pickups.push(item)
    }
    if (raised.length) frame.pickups.sort((a, b) => a.id - b.id)
    const removed = frame.pickups.filter((item) => item.expires !== undefined && matches(item))
    for (const item of removed) {
      frame.pickups.splice(frame.pickups.indexOf(item), 1)
      this.recycle(item)
    }
    const selected = frame.pickups.filter((item) => item.expires === undefined && matches(item))
    for (const item of selected) {
      delete item.flight
      item.cooldown = 0
      this.released.delete(item)
      this.relocate(item)
    }
    return removed.length + selected.length
  }
  private recycle(holder: Pilot | Pickup, next?: Pilot | Pickup) {
    const pad = this.reserved.get(holder)
    if (!pad) return
    this.reserved.delete(holder)
    if (next) this.reserved.set(next, pad)
    else {
      // Choose the landing after the final charge is spent. During a long
      // hold, another flag or a tank may have occupied a prospective site.
      const { frame } = this.s
      this.replace(pad, true)
      const index = frame.pickups.findIndex((q) => q.id > pad.id)
      frame.pickups.splice(index < 0 ? frame.pickups.length : index, 0, pad)
    }
  }
  private relocate(item: Pickup, spent = false) {
    const { map, frame, pickupRandom: random } = this.s
    const site = map.pickups[item.id]
    if (site.fixed) return
    if (map.respawnSpread === 'world') return scatterPickup(this.s, item)
    // Numeric spreads retain the placement rules of older custom maps.
    const spread =
      spent && !map.surface?.startsWith('bzw-')
        ? map.respawnSpread || 24
        : site.pool
          ? 0
          : (map.respawnSpread ?? 0)
    if (spread > 0) {
      const [x, z] = site.at
      for (let j = 0; j < 24; j++) {
        const a = random() * TAU,
          r = spread * Math.sqrt(0.25 + random() * 0.75)
        const p = { x: x + Math.cos(a) * r, z: z + Math.sin(a) * r, y: site.floor ?? 0 }
        if (
          dist(item, p) < 5 ||
          support(map, p) !== p.y ||
          !clear(map, p, CONTACT_RADIUS, warpHeight + HEIGHT) ||
          frame.pickups.some((other) => other !== item && dist(other, p) < 6) ||
          map.bases.some((b) => dist(at(b), p) < 10) ||
          map.gates.some((pair) => pair.some((g) => dist(at(g.at), p) < 7)) ||
          map.pads.some((pad) => dist(at(pad.at), p) < pad.radius + 2.5)
        )
          continue
        Object.assign(item, p)
        break
      }
    }
  }
  private replace(item: Pickup, spent = false) {
    const { map, frame } = this.s
    const duration = airTime(map.gravity)
    const wait = Math.max(0, map.pickups[item.id].cooldown - duration)
    this.relocate(item, spent)
    // Lock in the effect before the cloth appears. Identify must read
    // the same power in flight that the driver collects on landing.
    if (!spent && !map.balancedPickups) item.flag = this.s.choose(this.sets[item.id]).id
    item.flight = { path: 'arrive', altitude: warpHeight, landing: item.y, start: frame.tick + wait * HZ }
    item.cooldown = wait + duration
  }
  time() {
    const { frame } = this.s
    for (let i = frame.pickups.length - 1; i >= 0; i--) {
      const item = frame.pickups[i]
      const pilot = this.released.get(item)
      if (pilot && (!alive(pilot) || dist(pilot, item) > grabReach(pilot, this.s) + 0.05))
        this.released.delete(item)
      if (item.expires !== undefined) {
        item.expires = tickDown(item.expires)
        if (item.expires === 0 && !item.flight) {
          item.flight = { path: 'depart', start: frame.tick, altitude: warpHeight, landing: item.y }
          item.cooldown = airTime(this.s.map.gravity)
        }
      }
      if (item.cooldown > 0) {
        const flight = item.flight
        if (flight) {
          item.cooldown = Math.max(
            0,
            airTime(this.s.map.gravity, flight.altitude) - (frame.tick - flight.start) / HZ,
          )
          if (!item.cooldown) {
            delete item.flight
            if (flight.path === 'depart') {
              frame.pickups.splice(i, 1)
              this.recycle(item)
              continue
            }
          }
        } else item.cooldown = tickDown(item.cooldown)
        if (!flight && !this.s.map.balancedPickups && item.cooldown === 0 && item.expires === undefined)
          item.flag = this.s.choose(this.sets[item.id]).id
      }
    }
  }
  transferUses(from: Pilot, to: Pilot) {
    const power = this.carries.get(from)
    if (power) this.carries.set(to, power)
    this.carries.delete(from)
  }
  equip(p: Pilot, f: Flag) {
    if (p.teamFlag) return
    if (this.s.catalog.flags[p.flag]?.shot.transferPoints) this.recycle(p)
    delete p.door
    p.lock = ''
    const previous = this.s.catalog.flags[p.flag]
    this.carries.set(p, { id: this.s.map.pickups.length + ++this.serial, grabs: f.release?.grabs ?? 4 })
    p.flag = f.id
    fitShotSlots(p, this.s)
    if (f.sight.noBlip || f.sight.cloak === 'always')
      for (const other of this.s.frame.pilots) if (other.lock === p.id) other.lock = ''
    p.duration = f.duration
    p.charges = f.charges ?? 0
    p.shield = f.chassis.shield ?? 0
    p.repair = f.chassis.repair ?? 0
    p.hidden = 0
    refit(p, this.s.map, previous?.motion, f.motion)
    switch (f.chassis.onPickup) {
      case 'repair':
        this.s.heal(p)
        break
      case 'recharge':
        p.dashCd = 0
        break
      case 'cleanse':
        p.slow = 0
        p.jam = 0
        p.marked = 0
        break
      case 'surge':
        p.surge = 1.5
        break
    }
    this.s.report(p, 'grabbed ' + f.name + ' flag')
    this.s.emit(f.sticky ? 'squall' : 'grab', p, p.id, { info: f.id })
  }
  clear(p: Pilot, drop = false, transferTo?: Pilot) {
    const id = p.flag
    if (!id) return
    const { map, frame, catalog } = this.s
    const from = { x: p.x, z: p.z, y: p.y }
    const spentShield = catalog.flags[id].chassis.shield && !p.shield
    p.flag = ''
    fitShotSlots(p, this.s)
    delete p.door
    p.lock = ''
    p.duration = 0
    p.shield = 0
    p.charges = 0
    p.repair = 0
    p.hidden = 0
    refit(p, map, catalog.flags[id].motion)
    if (drop && !catalog.flags[id].sticky) {
      const height = catalog.flags[id].release?.height ?? warpHeight
      const grabs = (this.carries.get(p)?.grabs ?? 4) - 1
      const powerId = this.heldId(p) ?? map.pickups.length + ++this.serial
      this.carries.delete(p)
      const y = support(map, from)
      const leave = grabs <= 0 || !clear(map, { ...from, y }, 0.04, 1.6)
      const duration = airTime(map.gravity, height)
      const item: Pickup & { flag: string } = {
        id: powerId,
        flag: id,
        x: from.x,
        z: from.z,
        y,
        flight: {
          path: leave ? 'depart' : 'drop',
          start: frame.tick,
          altitude: height,
          landing: y,
          launch: from.y + HEIGHT,
        },
        cooldown: duration,
        expires: leave ? 0 : Math.max(11, duration + 4),
      }
      this.uses.set(item, grabs)
      this.recycle(p, item)
      frame.pickups.push(item)
      this.released.set(item, p)
      // Also guard the cooling site if it respawns under this same driver.
      for (const site of frame.pickups)
        if (site.expires === undefined && site.cooldown && dist(p, site) <= grabReach(p, this.s))
          this.released.set(site, p)
      // Defeat and the last shield charge already have their own sound.
      this.s.report(p, 'dropped ' + catalog.flags[id].name + ' flag')
      if (p.hp && !spentShield) this.s.emit('drop', p, p.id)
    } else {
      this.recycle(p, transferTo)
      if (p.hp) this.s.emit('clean', p, p.id, { info: id })
    }
  }
  update(p: Pilot, wantsDrop: boolean, wash: boolean) {
    const { catalog, frame } = this.s
    if (!alive(p) || p.teamFlag || p.handoff > 0) return
    const f = catalog.flags[p.flag]
    if (f) {
      p.duration = tickDown(p.duration)
      if ((f.duration > 0 && p.duration === 0) || (wash && f.sticky)) {
        this.clear(p)
        return
      }
      if (wantsDrop && !f.sticky && !insideCover(p, this.s)) {
        this.clear(p, true)
        return
      }
      if (f.chassis.repair) {
        p.repair = tickDown(p.repair)
        if (!p.repair) {
          this.s.heal(p)
          p.repair = f.chassis.repair
        }
      }
      return
    }
    if (wantsDrop) return
    for (let i = 0; i < frame.pickups.length; i++) {
      const item = frame.pickups[i]
      if (item.cooldown > 0 || this.released.get(item) === p || !canGrab(p, item, this.s)) continue
      this.collect(p, item)
      return
    }
  }
  collect(p: Pilot, item: Power) {
    const { catalog, frame, map } = this.s
    this.equip(p, catalog.flags[item.flag])
    if (item.expires !== undefined) {
      const uses = this.uses.get(item)
      if (uses) this.carries.set(p, { id: item.id, grabs: uses })
      this.recycle(item, p)
    } else if (catalog.flags[item.flag].shot.transferPoints && map.pickups[item.id]) {
      this.reserved.set(p, item)
    } else return this.replace(item)
    frame.pickups.splice(frame.pickups.indexOf(item), 1)
  }
}
