import { angleTo, clamp, dist, wrap, clear } from '../shared/geometry.js'
import { basePosition } from '../shared/layout.js'
import { freeFlagSlot } from '../shared/flag-pairs.js'
import { at, hasTeam, HZ, type Arena, type XZ } from '../shared/types.js'
import type { Contact, Objective, Observation, PickupMark } from './perception.js'
import type { Driver } from './sensors.js'

// Optional offline experiment. Production teams use the same assignment
// rules at every level. Only the lab supplies a scoring function.
type Bid = [self: Driver, target: XZ, view: Observation | undefined, arena: Arena]
export interface RunnerPolicy {
  predict(...bid: Bid): number
  observe?(name: string, objective: string, ...bid: Bid): void
}

export type Role = 'runner' | 'escort' | 'guard' | 'intercept' | 'sniper' | 'flank' | 'hunt' | 'carry'
const styles = ['courier', 'guardian', 'flanker', 'hunter', 'sniper', 'scout'] as const
export type Style = (typeof styles)[number]
export interface Order {
  role: Role
  objective?: string
  partner?: XZ
  destination?: XZ
  carrying?: boolean
  side?: number
  pickup?: PickupMark
}
export interface Sighting extends XZ {
  tick: number
  lost?: boolean
  power?: string
  beam?: boolean
  carrier?: string
}
interface Report {
  tick: number
  self: Driver
  view?: Observation
  destination?: XZ
}
export class Radio {
  readonly style: Style
  readonly queue: Report[] = []
  readonly sightings: Sighting[] = []
  order?: Order
  destination?: XZ
  lostAt?: number
  private waiting?: XZ & { y: number; since: number }
  private missed?: XZ & { y: number; until: number }
  constructor(
    readonly name: string,
    bias: number,
  ) {
    this.style = styles[bias % styles.length]
  }

  // Two dots can overlap on different decks. If we drive over one and
  // stay empty-handed, leave it for a later pass or a different floor.
  checkPickup(p: Driver, view: Observation) {
    const near = p.grounded && !p.flag && !p.teamFlag && view.flags.find((f) => dist(p, f) < 2.5)
    if (!near) this.waiting = undefined
    else if (!this.waiting || dist(near, this.waiting) > 3 || Math.abs(this.waiting.y - p.y) > 2)
      this.waiting = { x: near.x, y: p.y, z: near.z, since: view.tick }
    else if (view.tick - this.waiting.since >= HZ * 0.6)
      this.missed = { x: near.x, z: near.z, y: p.y, until: view.tick + HZ * 8 }
  }
  canCollect(p: Driver, f: XZ, tick: number) {
    return (
      !this.missed ||
      tick >= this.missed.until ||
      Math.abs(p.y - this.missed.y) > 2 ||
      dist(f, this.missed) > 4
    )
  }
}

interface Member extends Report {
  seat: Radio
}

function remember(known: Sighting[], c: Contact, tick: number) {
  if (c.friend || c.shielded) return
  // A report is a place and a time. Never attach an unseen track to it.
  const old = known.findIndex((s) => !s.lost && dist(s, c) < (c.seen ? 8 : 13))
  if (old >= 0) {
    const last = known[old]
    if (
      last.tick > tick ||
      ((last.power || last.beam) && !c.beam && c.identified === undefined && (!c.seen || c.carrying))
    )
      return
    known.splice(old, 1)
  }
  known.push({ x: c.x, z: c.z, tick, power: c.identified, beam: c.beam, carrier: c.teamFlag })
}

function refresh(known: Sighting[], view: Observation) {
  for (let i = known.length - 1; i >= 0; i--) {
    const s = known[i]
    if (view.tick - s.tick > HZ * (s.power || s.carrier || s.beam || s.lost ? 4 : 1.6)) known.splice(i, 1)
  }
  for (const c of view.contacts) remember(known, c, view.tick)
  if (known.length > 16) known.splice(0, known.length - 16)
}

function nearest<T extends XZ>(p: XZ, options: T[]) {
  let best: T | undefined,
    cost = Infinity
  for (const q of options) {
    const d = dist(p, q)
    if (d < cost) {
      cost = d
      best = q
    }
  }
  return best
}

function marker(b: Objective, arena: Arena) {
  return arena.rules.mode === 'capture' && !b.dropped && !b.taken
    ? basePosition(arena.map, arena.rules.teams.indexOf(b.team))
    : b
}

// Orders use only delayed radio reports. The controller never sees roster
// identifiers, unseen gear, unfiltered positions or another driver's input.
class Team {
  policy?: RunnerPolicy
  readonly members = new Set<Radio>()
  readonly sightings: Sighting[] = []
  private next = 0
  private signature = ''
  private checked = -1
  constructor(
    private arena: Arena,
    private team: string,
  ) {}

  update(cutoff: number) {
    if (cutoff === this.checked) return
    this.checked = cutoff
    const group: Member[] = []
    for (const seat of this.members) {
      while (seat.queue.length > 1 && seat.queue[1].tick <= cutoff) seat.queue.shift()
      const message = seat.queue[0]
      if (seat.lostAt !== undefined && seat.lostAt <= cutoff) {
        // Our last radio position is a reason for caution. It doesn't
        // tell us who made the kill or where the shooter is now.
        if (message && message.tick <= seat.lostAt && seat.lostAt - message.tick < HZ)
          this.sightings.push({ x: message.self.x, z: message.self.z, tick: seat.lostAt, lost: true })
        this.members.delete(seat)
        continue
      }
      if (message && message.tick <= cutoff && cutoff - message.tick < HZ) group.push({ ...message, seat })
    }
    // Deterministic tie breaks, even when the host rotates pickup priority.
    group.sort((a, b) => (a.seat.name < b.seat.name ? -1 : a.seat.name > b.seat.name ? 1 : 0))
    const data = group.filter((m) => m.view)
    const signals = new Map<string, Objective>()
    const friends: Contact[] = []
    for (const { view, self } of data) {
      for (const flag of view!.teamFlags) {
        const old = signals.get(flag.team)
        if (!old || flag.y !== undefined || (old.y === undefined && dist(self, flag) < 100))
          signals.set(flag.team, flag)
      }
      for (const c of view!.contacts) if (c.friend && c.teamFlag) friends.push(c)
    }
    const status =
      group.map((m) => [m.seat.name, m.self.flag, m.self.teamFlag].join('/')).join('|') +
      [...signals.values()].map((f) => f.team + Number(f.taken) + Number(f.dropped)).join('|') +
      friends.map((f) => f.teamFlag).join('/')
    if (this.next > cutoff && this.signature === status) return
    this.signature = status
    this.next = cutoff + Math.round(0.32 * HZ)
    for (const m of data) refresh(this.sightings, m.view!)
    this.assign(group, signals, friends)
    this.pickups(group)
  }

  private assign(group: Member[], signals: Map<string, Objective>, friends: Contact[]) {
    const { rules, map, catalog } = this.arena
    const home = basePosition(map, rules.teams.indexOf(this.team))
    const free = new Set(group)
    const give = (m: Member, order: Order) => {
      m.seat.order = order
      free.delete(m)
    }
    const choose = (score: (m: Member) => number) => {
      let best: Member | undefined,
        price = Infinity
      for (const m of free) {
        const cost = score(m)
        if (cost < price) {
          price = cost
          best = m
        }
      }
      return best
    }
    const lasers = this.sightings.filter(
      (s) => s.beam || (s.power && catalog.flags[s.power]?.shot.passCloaked),
    )
    const runCost = (m: Member, point: XZ) => {
      const { self: p, seat } = m
      const f = catalog.flags[p.flag]
      // Don't leave the offensive slot empty while a teammate is busy
      // countering a reported beam. A lone survivor can still take over.
      if (f?.sight.cloak === 'always' && !p.marked && lasers.some((s) => dist(s, p) < 190)) return 2000
      const ranged = f?.shot.seek || f?.shot.passCloaked
      const gear = f?.sticky ? 500 : ranged || f?.sight.cloak ? 65 : p.flag ? 22 : 0
      return (
        dist(p, point) / (f?.motion.speed ?? 1) +
        9 * Math.abs(wrap(angleTo(p, point) - p.yaw)) +
        gear -
        (seat.order?.role === 'runner' ? 22 : 0) -
        (seat.style === 'courier' ? 8 : 0) +
        (seat.style === 'sniper' && ranged ? 15 : 0)
      )
    }
    const capture = rules.mode === 'capture',
      relay = rules.mode === 'relay'
    let partner: XZ | undefined = friends.find((c) => c.teamFlag !== this.team)
    let carrying = !!partner
    let destination: XZ | undefined = partner ? home : undefined
    let returning = friends.some((c) => c.teamFlag === this.team)
    for (const m of group) {
      if (!m.self.teamFlag) continue
      give(m, { role: 'carry', objective: m.self.teamFlag })
      if (m.self.teamFlag === this.team) returning = true
      else {
        partner = m.self
        carrying = true
        destination = m.destination ?? home
      }
    }
    const own = signals.get(this.team)
    if (capture && own && (own.taken || own.dropped) && !returning) {
      const get = choose((m) => runCost(m, own) - (m.seat.order?.role === 'intercept' ? 25 : 0))
      if (get) give(get, { role: 'intercept', objective: this.team })
    }

    // Let a human carry. With no carrier, reserve one empty slot on the
    // shortest approach and keep the useful powers in the support group.
    if ((capture || relay) && !partner) {
      let targets = [...signals.values()].filter((f) => f.team !== this.team && (!f.taken || relay))
      if (!signals.size && capture)
        targets = rules.teams
          .filter((t) => t !== this.team)
          .map((team) => ({
            ...basePosition(map, rules.teams.indexOf(team)),
            team,
            taken: false,
            dropped: false,
            charged: false,
          }))
      const sites = targets.map((f) => ({ ...marker(f, this.arena), team: f.team }))
      const site =
        nearest(
          home,
          sites.filter((f) => signals.get(f.team)?.dropped),
        ) ?? nearest(home, sites)
      if (site || relay) {
        const target = site ?? at(map.relay)
        const policy = this.policy
        const runner = choose((m) => {
          const cost = runCost(m, target)
          if (!policy) return cost
          return cost - 45 * policy.predict(m.self, target, m.view, this.arena)
        })
        if (runner) {
          policy?.observe?.(runner.seat.name, site?.team ?? '*', runner.self, target, runner.view, this.arena)
          destination = target
          partner = runner.self
          give(runner, { role: 'runner', objective: site?.team ?? '*' })
        }
      }
    }
    if (capture && free.size >= 2 && !own?.taken && !own?.dropped) {
      const guard = choose(
        ({ self, seat }) =>
          dist(self, home) -
          (seat.order?.role === 'guard' ? 32 : 0) +
          (self.shield ? 34 : 0) -
          (seat.style === 'guardian' ? 13 : 0) +
          (catalog.flags[self.flag]?.shot.seek ? 30 : 0),
      )
      if (guard) give(guard, { role: 'guard' })
    }
    for (const m of free)
      if (catalog.flags[m.self.flag]?.shot.seek) give(m, { role: 'sniper', partner, destination, carrying })
    if (partner && free.size) {
      const escort = choose(
        ({ self, seat }) =>
          dist(self, partner) - (self.shield ? 48 : 0) - (seat.order?.role === 'escort' ? 17 : 0),
      )
      if (escort) give(escort, { role: 'escort', partner, side: 1, destination, carrying })
    }
    let i = 0
    for (const m of free) {
      const side = i % 2 === 0 ? -1 : 1
      give(m, {
        role: partner || i % 2 === 1 ? 'flank' : 'hunt',
        partner,
        side: side * (1 + Math.floor(i / 2) * 0.4),
        destination,
        carrying,
      })
      i++
    }
  }

  private pickups(group: Member[]) {
    const known = group.flatMap((m) => m.view?.flags.filter((f) => f.identified) ?? [])
    const taken: XZ[] = []
    const { catalog } = this.arena
    const laser = this.sightings.some((c) => c.beam || (c.power && catalog.flags[c.power]?.shot.passCloaked))
    for (const { view, self, seat } of group) {
      const order = seat.order
      if (
        !view ||
        !order ||
        !freeFlagSlot(self, this.arena) ||
        self.teamFlag ||
        order.role === 'runner' ||
        order.role === 'intercept'
      )
        continue
      let best = 57
      for (const mark of [...view.flags, ...known]) {
        if (!seat.canCollect(self, mark, view.tick) || taken.some((p) => dist(p, mark) < 5)) continue
        const label = known.find((f) => dist(f, mark) < 2)?.identified
        const f = label ? catalog.flags[label] : undefined
        if (f?.sticky || f?.chassis.blank || f?.id === self.flag) continue
        const cost =
          dist(self, mark) +
          14 * Math.abs(wrap(angleTo(self, mark) - self.yaw)) -
          (seat.style === 'scout' ? 14 : 0) -
          (seat.style === 'sniper' && f?.shot.seek ? 18 : 0) -
          (f?.sight.cloak && laser ? 65 : f?.shot.seek || f?.chassis.shield ? 32 : f ? 14 : 0)
        if (cost < best) {
          best = cost
          order.pickup = mark
        }
      }
      if (order.pickup) taken.push(order.pickup)
    }
  }
}

export class Coordinator {
  private teams = new Map<string, Team>()
  private policies = new Map<string, RunnerPolicy>()
  setPolicy(team: string, policy: RunnerPolicy) {
    this.policies.set(team, policy)
    const group = this.teams.get(team)
    if (group) group.policy = policy
  }
  constructor(private arena: Arena) {}
  send(seat: Radio, self: Driver, tick: number, view?: Observation) {
    if (!hasTeam(self.team, this.arena.rules.mode)) return
    let group = this.teams.get(self.team)
    if (!group) {
      this.teams.set(self.team, (group = new Team(this.arena, self.team)))
      group.policy = this.policies.get(self.team)
    }
    group.members.add(seat)
    seat.queue.push({ tick, self, view, destination: seat.destination })
    if (seat.queue.length > 10) seat.queue.shift()
  }
  leave(seat: Radio, lostAt?: number) {
    for (const [team, group] of this.teams) {
      if (!group.members.has(seat)) continue
      if (lostAt === undefined) group.members.delete(seat)
      else seat.lostAt = lostAt
      if (![...group.members].some((s) => s.lostAt === undefined)) this.teams.delete(team)
    }
  }
  receive(seat: Radio, p: Driver, view: Observation) {
    refresh(seat.sightings, view)
    seat.checkPickup(p, view)
    const team = this.teams.get(p.team)
    team?.update(view.tick)
    const shared = team && view.teammates > 0 ? team.sightings : []
    const order = view.teammates > 0 ? seat.order : undefined
    if (order?.pickup && !seat.canCollect(p, order.pickup, view.tick)) delete order.pickup
    return { order, shared }
  }
}

export function formationPoint(from: XZ, to: XZ, ahead: number, offset: number, arena: Arena) {
  const phi = angleTo(from, to)
  const y = 'y' in to && typeof to.y === 'number' ? to.y : 0
  for (const scale of [1, 0.55, -0.7, 0]) {
    const x = from.x + Math.sin(phi) * ahead + Math.cos(phi) * offset * scale
    const z = from.z - Math.cos(phi) * ahead + Math.sin(phi) * offset * scale
    const point = {
      x: clamp(x, 6 - arena.map.size[0] / 2, arena.map.size[0] / 2 - 6),
      z: clamp(z, 6 - arena.map.size[1] / 2, arena.map.size[1] / 2 - 6),
      y,
    }
    if (clear(arena.map, point, 3, 2.4)) return point
  }
  return to
}
