import { aperture } from '../shared/door.js'
import { basePosition } from '../shared/layout.js'
import { angleTo, clamp, dist, distanceTo, wrap } from '../shared/geometry.js'
import { at, HZ, neutral, type Commands, type Pilot, type Position, type XZ } from '../shared/types.js'
import { insideCover } from '../shared/motion.js'
import { navigation } from './navigation.js'
import { ability, Perception, type Contact, type Observation } from './perception.js'
import { leadGoal, lineUp, threatened, trackTarget } from './tactics.js'
import type { State } from './state.js'

function closest<T extends XZ>(from: XZ, targets: readonly T[]) {
  let best: T | undefined,
    range = Infinity
  for (const p of targets) {
    const d = dist(p, from)
    if (d < range) {
      range = d
      best = p
    }
  }
  return best
}
function memory(p: Pilot) {
  let bias = 0
  for (const c of p.id) bias = (bias * 31 + c.charCodeAt(0)) % 103
  return {
    plan: neutral(),
    path: [] as Position[],
    target: { x: p.x, z: p.z },
    nextPlan: 0,
    last: { x: p.x, z: p.z },
    blocked: 0,
    detour: 0,
    bias,
    time: 0,
    focus: '',
    nextShot: 0,
    reversing: false,
    sight: new Perception(),
  }
}
type Memory = ReturnType<typeof memory>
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

export class Bots {
  private minds = new Map<string, Memory>()
  private grid
  constructor(private readonly s: State) {
    this.grid = navigation(s.map)
  }
  remove(id: string) {
    this.minds.delete(id)
  }
  private goal(p: Pilot, rivals: Contact[], allies: Contact[], mind: Memory, view: Observation): XZ {
    const { map, rules, frame } = this.s
    const { banners } = view
    const own = banners.find((b) => b.team === p.team)
    const home = basePosition(map, rules.teams.indexOf(p.team))
    const carried = banners.find((b) => b.team === p.banner)
    if (carried && p.banner) {
      if (rules.mode === 'relay' && !carried.charged) {
        // Choose a beacon that also leaves a short run home. Prefer a clear
        // approach to one contested by a nearby visible opponent.
        let best = Infinity,
          result = home
        for (const pad of map.beacons) {
          const v = at(pad),
            rival = closest(v, rivals)
          const cost = dist(p, v) + dist(home, v) * 0.76 + (rival ? Math.max(0, 51 - dist(rival, v)) : 0)
          if (cost < best) {
            best = cost
            result = v
          }
        }
        return result
      }
      if (rules.mode === 'crown') {
        let best = -Infinity,
          target: Position = home
        for (const pad of [...map.beacons, ...map.bases]) {
          const v = at(pad),
            foe = closest(v, rivals)
          const price =
            (foe ? dist(foe, v) : 50) -
            0.24 * dist(p, v) -
            21 * Math.abs(wrap(angleTo(p, v) - p.yaw)) -
            (dist(p, v) < 22 ? 100 : 0)
          if (price > best) {
            best = price
            target = v
          }
        }
        return target
      }
      return home
    }
    if (rules.mode === 'relay' || rules.mode === 'crown') {
      const b = banners[0]
      if (b?.owner && rules.mode === 'relay' && allies.some((t) => t.id === b.owner)) {
        const approaching = closest(b, rivals)
        if (approaching && dist(approaching, b) < 83) return leadGoal(approaching, p)
        const relay = b.charged
          ? home
          : closest(
              b,
              map.beacons.map((v) => at(v)),
            )!
        // Escort the carrier on a staggered line toward the next objective.
        const phi = angleTo(b, relay) + (mind.bias % 2 ? -0.43 : 0.43)
        return { x: b.x + Math.sin(phi) * 19, z: b.z - Math.cos(phi) * 19 }
      }
      if (b) return b
    }
    if (rules.mode === 'capture') {
      const squad = frame.pilots.filter((t) => t.team === p.team)
      const slot = squad.indexOf(p)
      const guard = slot % 3 === 1 && squad.length > 1
      const urgent = own && (own.owner || own.reset > 0)
      if (urgent && (guard || dist(p, own) < 89)) {
        const runner = rivals.find((v) => v.id === own.owner)
        return runner ? leadGoal(runner, p) : own
      }
      const intruder = closest(home, rivals)
      if (guard && intruder && dist(home, intruder) < 79) return leadGoal(intruder, p)
      const courier = allies.find((t) => t.banner && t.banner !== p.team)
      if (courier && (guard || dist(p, courier) < 78)) {
        const threat = closest(courier, rivals)
        if (threat && dist(threat, courier) < 85) return leadGoal(threat, p)
        return { x: 0.75 * courier.x + 0.25 * home.x, z: 0.75 * courier.z + 0.25 * home.z }
      }
      if (guard && frame.tick % (HZ * 32) < HZ * 9) {
        const patrol = { x: home.x * 0.66, z: home.z * 0.66, y: home.y }
        // Leave a teammate's starting lane clear.
        if (squad.some((q) => !q.bot) && rules.minutes * 60 - frame.remaining < 7) {
          const side = p.x * home.z - p.z * home.x < 0 ? -1 : 1
          patrol.x += home.z * side * 0.43
          patrol.z -= home.x * side * 0.43
        }
        return patrol
      }
      const choices = banners.filter((b) => b.team !== p.team && !b.owner)
      let best = Infinity,
        pick: XZ | undefined
      for (const b of choices) {
        const enemy = closest(b, rivals)
        const cost =
          dist(p, b) +
          (enemy ? Math.max(0, 47 - dist(b, enemy)) * 0.55 : 0) +
          15 * Math.abs(wrap(angleTo(p, b) - p.yaw))
        if (cost < best) {
          best = cost
          pick = b
        }
      }
      if (pick) return pick
      if (urgent) return own
    }
    const enemy = closest(p, rivals)
    if (enemy) return leadGoal(enemy, p)
    const deck = [...map.beacons, map.relay]
    return at(deck[(Math.floor(frame.tick / (HZ * 7)) + mind.bias) % deck.length])
  }

  private route(p: Pilot, mind: Memory, target: XZ, tick: number) {
    const flight = this.s.catalog.flags[p.flag]?.motion
    if (p.zoned || flight?.traverse === 'forward') return target
    if (this.grid.direct(p, target)) {
      mind.path = []
      mind.nextPlan = 0
      return target
    }
    if (tick >= mind.nextPlan || dist(target, mind.target) > 14) {
      mind.path = this.grid.route(p, target)
      mind.target = { x: target.x, z: target.z }
      mind.nextPlan = tick + HZ + (mind.bias % 13)
    }
    while (mind.path.length && Math.abs(mind.path[0].y - p.y) < 2 && dist(mind.path[0], p) < 2.75)
      mind.path.shift()
    for (let i = Math.min(mind.path.length - 1, 12); i > 0; i--) {
      if (this.grid.direct(p, mind.path[i])) {
        mind.path.splice(0, i)
        break
      }
    }
    return mind.path[0] ?? target
  }

  think(p: Pilot): Commands {
    if (p.hp <= 0) {
      this.remove(p.id)
      return neutral()
    }
    const { catalog, rules, frame, map } = this.s
    const { tick } = frame
    let mind = this.minds.get(p.id)
    if (!mind) {
      mind = memory(p)
      this.minds.set(p.id, mind)
    }
    if (mind.time > tick) return hold(mind.plan)
    const skill = ability[rules.difficulty]
    mind.time = tick + skill.cadence
    const observed = mind.sight.sample(this.s, p)
    if (!observed) return neutral()
    const age = (tick - observed.tick) / HZ
    const allies = observed.contacts.filter((c) => c.friend),
      rivals = observed.contacts.filter((c) => !c.friend)
    const foe = trackTarget(p, rivals, mind.focus, age, skill, this.s)
    const cmd = neutral()
    const m = catalog.flags[p.flag]
    const inCover = insideCover(p, this.s)
    const home = this.s.base(p)
    let target = this.goal(p, rivals, allies, mind, observed)
    const approaching =
      !p.banner && observed.banners.some((b) => !b.owner && b.team !== p.team && dist(p, b) < 24)
    if (
      m &&
      !m.sticky &&
      !inCover &&
      (approaching ||
        m.chassis.blank ||
        (m.shot.effect === 'steal' && foe && !foe.carrying && !foe.marked) ||
        (p.zoned && !foe && rivals.some((q) => q.seen && !q.zoned) && this.grid.direct(p, target)))
    )
      cmd.drop = true
    if (m?.sticky && !p.banner) {
      const wash = closest(
        p,
        map.pads.filter((v) => v.kind === 'wash').map((v) => at(v.at)),
      )
      if (wash && dist(p, wash) < 30) target = wash
    } else if (!p.flag && !p.banner && !approaching) {
      const opening = rules.mode === 'capture' && rules.minutes * 60 - frame.remaining < 6
      const along = dist(p, target)
      const f = closest(
        p,
        observed.flags.filter((q) => {
          if (dist(p, q) > 25 || !this.grid.direct(p, q)) return false
          if (opening && allies.some((a) => dist(a, q) < 55)) return false
          return dist(p, q) + dist(q, target) < along + 7 && Math.abs(wrap(angleTo(p, q) - p.yaw)) < 1.44
        }),
      )
      if (f) target = f
    }
    const waypoint = this.route(p, mind, target, tick)
    const remaining = dist(p, waypoint)
    let desired = angleTo(p, waypoint)
    const range = foe ? dist(p, foe) : Infinity
    let fight = false
    if (foe) {
      const ready = p.cooldown <= 1 / HZ && !inCover && !cmd.drop && tick >= mind.nextShot
      const heading = lineUp(p, foe, allies, age, skill, this.s, cmd, ready)
      const must =
        rules.mode === 'solo' ||
        rules.mode === 'skirmish' ||
        foe.banner === p.team ||
        (rules.mode === 'capture' && distanceTo(p, home) < 72) ||
        (foe.marked && rules.mode === 'crown')
      const arc = Math.abs(wrap(heading - desired))
      fight =
        !p.banner &&
        !approaching &&
        range > 2 &&
        !inCover &&
        (must || arc < 0.47 || (range < 71 && arc < 1.58 && (tick + mind.bias * 43) % (HZ * 4) < HZ * 1.71))
      if (fight) desired = heading + Math.sin(tick * 0.053 + mind.bias) * skill.sway
      if (cmd.fire) mind.nextShot = tick + Math.round(HZ * skill.patience * (0.74 + this.s.random() * 0.53))
      mind.focus = foe.id
    } else mind.focus = ''
    let delta = wrap(desired - p.yaw)
    const reverse =
      !fight &&
      !inCover &&
      Math.abs(delta) > (mind.reversing ? 1.91 : 2.39) &&
      (remaining < 43 || (!!p.banner && remaining < 75))
    mind.reversing = reverse
    if (reverse) delta = wrap(delta - Math.PI)
    cmd.turn = clamp((delta * (fight ? 8 : 5.4)) / (m?.motion.turn ?? 1), -1, 1)
    // Slow down near a turn. A carrier needs to cross a base circle, not
    // stop at the exact center, so keep moving through the final approach.
    const approach = mind.path.length ? Math.min(1, (remaining + 2) / 12) : Math.min(1, (remaining + 1.3) / 8)
    const correction = clamp(1.32 - Math.abs(delta) * 1.37, 0, 1)
    cmd.drive = approach * correction * (reverse ? -1 : 1)
    if (fight && Math.abs(delta) < 0.5) {
      if (m?.chassis.ram || (foe && foe.y < -0.53)) cmd.drive = 1
      else if (range < 32) cmd.drive = range < 13 ? -0.5 : range < 22 ? 0.2 : 0.51
    }
    if (inCover) cmd.drive = Math.max(cmd.drive, 0.56)
    if (threatened(p, observed, age, this.s) && this.s.random() < skill.dodge && !inCover) cmd.jump = true
    if (dist(mind.last, p) < 0.18 && Math.abs(mind.plan.drive) > 0.4 && p.grounded) mind.blocked++
    else mind.blocked = Math.max(0, mind.blocked - 1)
    if (mind.blocked > 4) {
      cmd.jump = rules.jump
      mind.nextPlan = 0
      mind.blocked = 0
      mind.detour = tick + 27
    }
    if (mind.detour > tick && !inCover) {
      cmd.drive = -0.75
      cmd.turn = mind.bias % 2 ? 1 : -1
    }
    if (m?.motion.invert && rules.difficulty !== 'rookie') {
      cmd.drive *= -1
      cmd.turn *= -1
    }
    if (m?.use?.kind === 'door' && !cmd.drop && !inCover) {
      // Judge an opening from the same waypoint and observed traffic as
      // a normal drive. A bot has no knowledge of hidden landing hazards.
      if (!p.door) {
        if (!fight && remaining > 36 && Math.abs(delta) < 0.09 && p.grounded && cmd.drive > 0.5)
          cmd.use = true
      } else {
        const destination = aperture(p.door, tick)
        const near = dist(destination, waypoint)
        const parked = tick >= p.door.stop
        if (
          (parked || near < 12 || dist(destination, p) > 52) &&
          near + 7 < remaining &&
          !observed.contacts.some((q) => dist(q, destination) < 7)
        )
          cmd.use = true
        else if (parked && tick > p.door.stop + HZ) cmd.drop = !m.sticky
      }
    }
    if (p.banner && rules.mode === 'relay' && observed.banners[0]?.charged) {
      cmd.pass = allies.some(
        (q) =>
          q.seen &&
          !q.banner &&
          !q.carrying &&
          distanceTo(q, home) + 5 < distanceTo(p, home) &&
          dist(q, p) < 15 &&
          Math.abs(wrap(angleTo(p, q) - p.yaw)) < 0.11 &&
          this.grid.direct(p, q),
      )
    }
    mind.last = { x: p.x, z: p.z }
    mind.plan = cmd
    return cmd
  }
}
