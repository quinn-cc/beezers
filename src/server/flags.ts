import type { Flag } from '../shared/content.js'
import { canTakePower, droppablePower, freeFlagSlot, powerState, syncPair } from '../shared/flag-pairs.js'
import { removePower, setPowers } from '../shared/power-state.js'
import { airTime, warpHeight } from '../shared/flag-flight.js'
import { clear, dist, support, TAU } from '../shared/geometry.js'
import { tickDown, insideCover } from '../shared/motion.js'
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
  type PowerState,
} from '../shared/types.js'
import type { State } from './state.js'
import { scatterPickup } from './flag-placement.js'

type Power = Pickup & { flag: string }
type Carry = { flag: string; id: number; grabs: number }

export class Flags {
  // A released flag can be collected by anyone else once its delay ends.
  // The previous holder has to leave its radius first. Keep this private.
  private released = new WeakMap<Pickup, Pilot>()
  // A regular pad starts a new arrival while its collected power is
  // being carried. Keep the two distinct in /flag show and /flag reset.
  private serial = 0
  private carries = new WeakMap<Pilot, Carry[]>()
  private uses = new WeakMap<Pickup, number>()
  // A single-shot point flag reserves its pad while held or dropped. Only
  // spending the shot or losing the loose flag starts its next arrival.
  private reserved = new WeakMap<Carry | Pickup, Power>()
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
  held(holder: Pilot) {
    return this.carries.get(holder) ?? []
  }
  heldId(holder: Pilot) {
    return this.held(holder).at(-1)?.id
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
  private recycle(holder: Carry | Pickup, next?: Carry | Pickup) {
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
  private acquired(p: Pilot, f: Flag) {
    if (f.sight.noBlip || f.sight.cloak === 'always')
      for (const other of this.s.frame.pilots) if (other.lock === p.id) other.lock = ''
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
  equip(p: Pilot, f: Flag) {
    this.attach(p, f)
  }
  private attach(p: Pilot, f: Flag) {
    if (f.components) return
    if (this.s.map.plugins?.includes('double-flags')) {
      if (!canTakePower(p, this.s, f.id)) return
    } else {
      if (p.teamFlag) return
      for (const previous of this.held(p)) this.recycle(previous)
      this.carries.delete(p)
    }
    const carry: Carry = {
      id: this.s.map.pickups.length + ++this.serial,
      flag: f.id,
      grabs: f.release?.grabs ?? 4,
    }
    const next = {
      flag: f.id,
      duration: f.duration,
      charges: f.charges ?? 0,
      shield: f.chassis.shield ?? 0,
      repair: f.chassis.repair ?? 0,
    }
    const keep = this.held(p)
    if (keep.length) setPowers(p, this.s, p, next)
    else setPowers(p, this.s, next)
    this.carries.set(p, [...keep, carry])
    this.acquired(p, f)
    return carry
  }
  // A Thief exchanges itself for one real flag. Keep the donor's remaining
  // charges, drop count, timing and reserved pad with that exact flag.
  steal(from: Pilot, to: Pilot, thief: string) {
    const kept = to.pair?.find((part) => part.flag !== thief)
    const choices = from.pair ?? [from]
    const taken = choices.findLast((part) => part.flag !== kept?.flag)
    if (!taken?.flag) return false
    const state = powerState(taken)
    const carry = this.detach(from, state.flag)
    if (!carry) return false
    removePower(from, this.s, state.flag)
    if (from.hp) this.s.emit('clean', from, from.id, { info: state.flag })
    const spent = this.detach(to, thief)
    if (spent) this.recycle(spent)
    if (kept) setPowers(to, this.s, kept, state)
    else setPowers(to, this.s, state)
    this.carries.set(to, [...this.held(to), carry])
    this.acquired(to, this.s.catalog.flags[state.flag])
    return true
  }
  private detach(p: Pilot, id: string) {
    const list = this.held(p)
    const index = list.findIndex((item) => item.flag === id)
    if (index === -1) return
    const [carry] = list.splice(index, 1)
    if (!list.length) this.carries.delete(p)
    return carry
  }
  // Death, disconnect and a duel reset apply to every power. Normal drops,
  // charges, theft and selective administrative resets only affect one.
  clear(p: Pilot, drop = false) {
    if (!p.flag) return
    if (p.pair) this.release(p, p.pair[1].flag, drop)
    this.release(p, p.flag, drop)
  }
  release(p: Pilot, id: string, drop = false) {
    const state = p.pair ? p.pair.find((part) => part.flag === id) : p
    if (!id || state?.flag !== id) return
    const { map, frame, catalog } = this.s
    const from = { x: p.x, z: p.z, y: p.y }
    const spentShield = catalog.flags[id].chassis.shield && !state.shield
    const carry = this.detach(p, id)
    removePower(p, this.s, id)
    if (drop && !catalog.flags[id].sticky) {
      const height = catalog.flags[id].release?.height ?? warpHeight
      const grabs = (carry?.grabs ?? 4) - 1
      const powerId = carry?.id ?? map.pickups.length + ++this.serial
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
      if (carry) this.recycle(carry, item)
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
      if (carry) this.recycle(carry)
      if (p.hp) this.s.emit('clean', p, p.id, { info: id })
    }
  }
  clearSticky(p: Pilot) {
    for (const part of p.pair ?? [p]) if (this.s.catalog.flags[part.flag]?.sticky) this.release(p, part.flag)
  }
  block(p: Pilot) {
    const shield = p.pair?.find((part) => part.shield > 0) ?? p
    if (!shield.shield) return false
    if (--shield.shield === 0) this.release(p, shield.flag, true)
    else syncPair(p)
    return true
  }
  spendShot(p: Pilot, carried: readonly Carry[], when: 'before' | 'after') {
    // A point stake leaves before any reversal. Other flags must still
    // work on their last shot. Thief may already have exchanged its slot,
    // even for another copy of the same power, so check the carry itself.
    for (const item of carried) {
      if (!this.held(p).includes(item)) continue
      const stake = this.s.catalog.flags[item.flag].shot.transferPoints
      if ((stake ? 'before' : 'after') !== when) continue
      const state = p.pair ? p.pair.find((part) => part.flag === item.flag) : p
      if (state?.charges && --state.charges === 0) this.release(p, item.flag)
    }
    syncPair(p)
  }
  private tickPower(p: Pilot, part: PowerState, wash: boolean) {
    const f = this.s.catalog.flags[part.flag]
    part.duration = tickDown(part.duration)
    if ((f.duration > 0 && !part.duration) || (wash && f.sticky)) return true
    if (f.chassis.repair) {
      part.repair = tickDown(part.repair)
      if (!part.repair) {
        this.s.heal(p)
        part.repair = f.chassis.repair
      }
    }
    return false
  }
  update(p: Pilot, wantsDrop: boolean, wash: boolean) {
    if (!alive(p)) return false
    if (p.pair) {
      const [a, b] = p.pair
      const first = this.tickPower(p, a, wash)
      const last = this.tickPower(p, b, wash)
      if (first) this.release(p, a.flag)
      if (last) this.release(p, b.flag)
      if (first || last) return false
      syncPair(p)
    } else if (p.flag && this.tickPower(p, p, wash)) {
      this.clear(p)
      return false
    }
    if (p.handoff > 0) return false
    if (wantsDrop) {
      const id = droppablePower(p, this.s.catalog)
      if (id && !insideCover(p, this.s)) this.release(p, id, true)
      return false
    }
    if (!freeFlagSlot(p, this.s)) return false
    for (const item of this.s.frame.pickups) {
      if (
        item.cooldown > 0 ||
        item.flag === p.flag ||
        this.released.get(item) === p ||
        !canGrab(p, item, this.s)
      )
        continue
      this.collect(p, item)
      return true
    }
    return false
  }
  collect(p: Pilot, item: Power) {
    const { catalog, frame, map } = this.s
    if (!canTakePower(p, this.s, item.flag)) return
    const carry = this.attach(p, catalog.flags[item.flag])
    if (!carry) return
    if (item.expires !== undefined) {
      carry.id = item.id
      carry.grabs = this.uses.get(item) ?? carry.grabs
      this.recycle(item, carry)
    } else if (catalog.flags[item.flag].shot.transferPoints && map.pickups[item.id]) {
      carry.id = item.id
      this.reserved.set(carry, item)
    } else return this.replace(item)
    frame.pickups.splice(frame.pickups.indexOf(item), 1)
  }
}
