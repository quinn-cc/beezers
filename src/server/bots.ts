import { HZ, neutral, type Commands, type Pilot } from '../shared/types.js'
import { Controller, memory } from './controller.js'
import { readDriver, type Driver } from './sensors.js'
import { ability, Perception } from './perception.js'
import type { Policy } from './policy.js'
import { policies } from './network.js'
import trained from './models/duelist.json' with { type: 'json' }
import type { State } from './state.js'

const neural = policies(trained)

function hold(plan: Commands) {
  return {
    ...plan,
    dash: false,
    jump: false,
    pass: false,
    drop: false,
    fire: false,
    use: false,
    identify: false,
  }
}

interface Seat {
  sight: Perception
  mind: ReturnType<typeof memory>
  time: number
  last: Driver
}

// Boundary with the simulation. All controllers work with copied
// instruments and public course geometry, and submit ordinary player input.
export class Bots {
  private readonly seats = new Map<string, Seat>()
  private controller?: Controller
  private readonly policies = new Map<string, Policy>()
  constructor(private readonly s: State) {
    // Public rooms never add bots. Avoid building a large navigation
    // grid for a human-only match.
    if (s.rules.fill) this.controller = this.createController()
  }
  private createController() {
    const { catalog, rules, map } = this.s
    // A course blueprint can contain secret pickup pools. Never pass those
    // or unrelated course definitions through the navigation interface.
    const course = { ...map, pickups: [] }
    return new Controller({
      catalog: { ...catalog, maps: { [map.id]: course } },
      rules,
      map: course,
    })
  }
  // For in-process training/evaluation. No network-facing model loader.
  setPolicy(id: string, policy: Policy) {
    this.policies.set(id, policy)
  }
  remove(id: string) {
    this.seats.delete(id)
    this.policies.delete(id)
  }
  announcement(p: Pilot, other?: string) {
    const target = other ? this.s.player(other) : undefined
    this.seats
      .get(p.id)
      ?.sight.report(target?.name ?? '', target?.team ?? '', target?.flag ?? '', this.s.frame.tick)
  }
  think(p: Pilot): Commands {
    if (p.hp <= 0) {
      this.seats.delete(p.id)
      return neutral()
    }
    const tick = this.s.frame.tick
    let seat = this.seats.get(p.id)
    if (!seat) {
      const last = readDriver(p, 0)
      seat = { sight: new Perception(), mind: memory(last, p.name), last, time: tick }
      this.seats.set(p.id, seat)
    }
    if (seat.time > tick) return hold(seat.mind.plan)
    const difficulty = this.s.rules.difficulty
    const skill = ability[difficulty]
    seat.time = tick + skill.cadence
    const me = readDriver(p, skill.cadence / HZ, seat.last)
    seat.last = me
    const observed = seat.sight.sample(this.s, p)
    if (!observed) return neutral()
    const policy =
      this.policies.get(p.id) ?? (difficulty === 'neural' ? neural(this.s.rules.mode) : undefined)
    this.controller ??= this.createController()
    return this.controller.decide(me, seat.mind, tick, observed, skill, policy)
  }
}
