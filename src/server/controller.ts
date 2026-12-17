import { escapeDrive } from './evasion.js'
import { basePosition } from '../shared/layout.js'
import { rogue } from '../shared/teams.js'
import { angleTo, clamp, dist, distanceTo, wrap, randomSeed } from '../shared/geometry.js'
import { at, HZ, neutral, type Commands, type Arena, type Position, type XZ } from '../shared/types.js'
import { insideCover } from '../shared/motion.js'
import { areaRadius } from '../shared/shots.js'
import { navigation } from './navigation.js'
import type { Contact, Observation, Skill } from './perception.js'
import {
  leadGoal,
  estimateAim,
  canRelease,
  closestThreat,
  canLeap,
  evade,
  trackTarget,
  recognized,
  wantsShot,
} from './tactics.js'
import type { Driver } from './sensors.js'
import { features, type Policy, type Choice } from './policy.js'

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
export function memory(p: Driver, name: string) {
  let bias = 0
  for (const c of name) bias = (bias * 31 + c.charCodeAt(0)) % 103
  return {
    plan: neutral(),
    path: [] as Position[],
    target: { x: p.x, z: p.z },
    nextPlan: 0,
    last: { x: p.x, z: p.z },
    blocked: 0,
    detour: 0,
    bias,
    nextIdentify: 0,
    nextDoor: 0,
    parked: 0,
    portal: undefined as XZ | undefined,
    focus: '',
    nextShot: 0,
    clearAt: 0,
    escape: 0,
    reversing: false,
    random: randomSeed((bias + 1) * 8675309),
  }
}
type Memory = ReturnType<typeof memory>

export class Controller {
  private readonly grid
  constructor(private readonly arena: Arena) {
    this.grid = navigation(arena.map)
  }
  private goal(p: Driver, rivals: Contact[], allies: Contact[], mind: Memory, view: Observation): XZ {
    const { map, rules } = this.arena
    const { banners } = view
    const own = banners.find((b) => b.team === p.team)
    const home = p.team === rogue ? at(map.relay) : basePosition(map, rules.teams.indexOf(p.team))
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
    if ((rules.mode === 'relay' && p.team !== rogue) || rules.mode === 'crown') {
      const b = banners[0]
      if (b?.taken && rules.mode === 'relay' && allies.some((t) => t.banner === b.team)) {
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
    if (rules.mode === 'capture' && p.team !== rogue) {
      const guard = mind.bias % 3 === 1 && view.teammates > 0
      const urgent = own && (own.taken || own.dropped)
      if (urgent && (guard || dist(p, own) < 89)) {
        const runner = rivals.find((v) => v.banner === own.team)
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
      if (guard && view.tick % (HZ * 32) < HZ * 9) {
        const patrol = { x: home.x * 0.66, z: home.z * 0.66, y: home.y }
        // Leave a teammate's starting lane clear.
        if (rules.minutes > 0 && rules.minutes * 60 - view.seconds < 7) {
          const side = p.x * home.z - p.z * home.x < 0 ? -1 : 1
          patrol.x += home.z * side * 0.43
          patrol.z -= home.x * side * 0.43
        }
        return patrol
      }
      const choices = banners.filter((b) => b.team !== p.team && !b.taken)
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
    // A nearby dot behind us may cost a four-second turn. Look for a
    // clearer approach on the facing side of the radar before reversing.
    let chase: Contact | undefined,
      price = Infinity
    for (const rival of rivals) {
      const angle = Math.abs(wrap(angleTo(p, rival) - p.yaw))
      const cost = dist(p, rival) + 11 * angle + (rival.elevation > 0 ? 10 : 0) + (rival.shielded ? 12 : 0)
      if (cost < price) {
        chase = rival
        price = cost
      }
    }
    if (chase) return leadGoal(chase, p)
    const deck = [...map.beacons, map.relay]
    return at(deck[(Math.floor(view.tick / (HZ * 7)) + mind.bias) % deck.length])
  }

  private route(p: Driver, mind: Memory, target: XZ, tick: number) {
    const flight = this.arena.catalog.flags[p.flag]?.motion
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

  decide(
    p: Driver,
    mind: Memory,
    tick: number,
    observed: Observation,
    skill: Skill,
    policy?: Policy,
  ): Commands {
    const { catalog, rules, map } = this.arena
    const age = (tick - observed.tick) / HZ
    const allies = observed.contacts.filter((c) => c.friend),
      rivals = observed.contacts.filter((c) => !c.friend)
    const foe = trackTarget(p, rivals, mind.focus, age, skill, this.arena)
    const cmd = neutral()
    const m = catalog.flags[p.flag]
    const inCover = insideCover(p, this.arena)
    const hunting = rules.mode === 'skirmish' || (p.team === rogue && rules.mode !== 'crown')
    const home = p.team === rogue ? undefined : map.bases[rules.teams.indexOf(p.team)]
    let target = this.goal(p, rivals, allies, mind, observed)
    const approaching =
      !hunting && !p.banner && observed.banners.some((b) => !b.taken && b.team !== p.team && dist(p, b) < 24)
    if (
      m &&
      !m.sticky &&
      !inCover &&
      (approaching ||
        m.chassis.blank ||
        (m.shot.effect === 'steal' && !foe && rivals.some((q) => q.seen && !q.carrying && !q.marked)) ||
        (p.zoned &&
          rivals.some((q) => q.seen && recognized(q, this.arena)?.motion.traverse !== 'gate') &&
          this.grid.direct(p, target)))
    )
      cmd.drop = true
    if (m?.sticky && !p.banner) {
      const wash = closest(
        p,
        map.pads.filter((v) => v.kind === 'wash').map((v) => at(v.at)),
      )
      if (wash && dist(p, wash) < 30) target = wash
    } else if (!p.flag && !p.banner && !approaching) {
      const opening =
        rules.mode === 'capture' && rules.minutes > 0 && rules.minutes * 60 - observed.seconds < 6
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
    const aim = foe && estimateAim(p, foe, allies, age, skill, this.arena)
    const threat = foe && recognized(foe, this.arena)
    const ready = !p.cooldown && !inCover && !cmd.drop && tick >= mind.nextShot
    const range = aim?.range ?? Infinity
    let fight = false
    if (foe && aim) {
      const must =
        hunting ||
        foe.banner === p.team ||
        (rules.mode === 'capture' && home && distanceTo(p, home) < 72) ||
        (foe.marked && rules.mode === 'crown')
      const arc = Math.abs(wrap(aim.heading - desired))
      fight =
        !p.banner &&
        !approaching &&
        range > 2 &&
        !aim.obstructed &&
        !inCover &&
        (must || arc < 0.47 || (range < 71 && arc < 1.58 && (tick + mind.bias * 43) % (HZ * 4) < HZ * 1.71))
      if (fight) desired = aim.heading + Math.sin(tick * 0.053 + mind.bias) * skill.sway
      if (aim.lock) cmd.use = true
      mind.focus = foe.id
    } else mind.focus = ''
    // Use R occasionally, just like a human. An R response is never an
    // extra target sensor. It only labels a callsign still on screen.
    if (
      !cmd.use &&
      tick >= mind.nextIdentify &&
      observed.contacts.some(
        (c) =>
          c.seen && c.carrying && c.identified === undefined && Math.abs(wrap(angleTo(p, c) - p.yaw)) < 0.285,
      )
    ) {
      cmd.identify = true
      mind.nextIdentify = tick + Math.round(HZ * (rules.difficulty === 'rookie' ? 1.75 : 0.72))
    }

    let delta = wrap(desired - p.yaw)
    const reverse =
      !fight &&
      (!hunting || !!m?.chassis.ram || !!mind.path.length || remaining < 18) &&
      !inCover &&
      Math.abs(delta) > (mind.reversing ? 1.91 : 2.39) &&
      (remaining < 43 || (!!p.banner && remaining < 75))
    mind.reversing = reverse
    if (reverse) delta = wrap(delta - Math.PI)
    const steer = (m?.motion.turn ?? 1) * (p.buried > 0 ? 0.55 : 1)
    // Match the target's apparent angular motion while closing the remaining
    // angle. Pure proportional steering lags behind a crossing driver.
    const follow = fight && aim ? (aim.rate * skill.aim) / catalog.physics.turn : 0
    const gain = fight ? Math.min(12, (0.86 * HZ) / (skill.cadence * catalog.physics.turn)) : 5.4
    cmd.turn = clamp((delta * gain + follow) / Math.max(0.25, steer), -1, 1)
    const approach = mind.path.length ? Math.min(1, (remaining + 2) / 12) : Math.min(1, (remaining + 1.3) / 8)
    const correction = clamp(1.32 - Math.abs(delta) * 1.37, 0, 1)
    cmd.drive = approach * correction * (reverse ? -1 : 1)
    const ram = !!threat?.chassis.ram
    const wave = threat?.shot.kind === 'wave' ? areaRadius(threat.shot) : 0
    if (fight && foe && Math.abs(delta) < 0.55) {
      if (m?.chassis.ram || threat?.motion.bury || foe.height < 1.1) cmd.drive = 1
      else if ((wave && range < wave + 14) || (ram && range < 44)) cmd.drive = -0.5
      else if (m?.shot.kind === 'wave' || threat?.shot.seek) cmd.drive = 1
      else if (m?.shot.seek && range < catalog.physics.shotSpeed * 0.72) cmd.drive = -0.5
      else if (range < 32) cmd.drive = range < 14 ? -0.5 : range < 22 ? 0.16 : 0.52
      // Close when trading at short range. Back out of a long-range duel
      // while reloading, especially against an identified beam or shield.
      else if (!ready && (threat?.shot.pierce || threat?.chassis.shield) && range < 72) cmd.drive = -0.5
    }
    if (inCover) cmd.drive = Math.max(cmd.drive, 0.56)
    const leap = !inCover && canLeap(p, this.arena)
    const imminent = ram && range < 23 && range > 11 && !p.protected && !p.shield
    const holding = tick < mind.clearAt && !inCover && p.grounded
    let danger = closestThreat(
      p,
      observed,
      age,
      this.arena,
      skill.aim >= 0.9 ? (holding ? mind.escape : cmd.drive) : undefined,
    )
    let avoid = escapeDrive(p, danger, leap)
    const demo = (): Choice => ({
      drive: avoid ?? (holding ? mind.escape : cmd.drive),
      turn: cmd.turn,
      fire: !!(foe && aim && wantsShot(aim, foe)),
      jump: leap && (imminent || (avoid === undefined && evade(p, danger, this.arena))),
    })
    let choice: Choice
    if (policy && fight && foe && aim) {
      const input = features(
        p,
        foe,
        aim,
        danger,
        ready,
        leap,
        age,
        this.arena,
        remaining,
        mind.escape,
        holding ? (mind.clearAt - tick) / HZ : 0,
      )
      const label = policy.observe ? demo() : undefined
      if (label) policy.observe?.(input, label)
      choice = policy.act?.(input) ?? label ?? demo()
      // Blend the learned steering with the intercept calculation at the
      // center of the reticle. Only the ordinary turn command changes.
      const precision = skill.aim >= 0.9 && Math.abs(aim.error) < 0.12 && aim.safe
      cmd.turn = clamp(precision && choice.fire ? cmd.turn * 0.75 + choice.turn * 0.25 : choice.turn, -1, 1)
      // Imminent crossings need a definite stop, acceleration or reversal.
      // Keep the chosen lane until the return clears the hull. A soft
      // throttle from the network can still put us directly in its path.
      const learned = clamp(choice.drive, -0.5, 1)
      // Recheck a change of pace. A crossing can miss a full-speed
      // driver but hit one who chooses a slightly lower throttle.
      if (
        observed.incoming.length &&
        avoid === undefined &&
        !holding &&
        p.grounded &&
        !choice.jump &&
        Math.abs(learned - cmd.drive) > 0.025 &&
        (!danger || danger.eta > 0.6)
      ) {
        const crossing = closestThreat(p, observed, age, this.arena, learned)
        if (crossing && crossing.eta <= 0.42) {
          avoid = cmd.drive
          danger = crossing
        }
      }
      cmd.drive = avoid ?? (holding ? mind.escape : learned)
    } else {
      choice = demo()
      cmd.drive = choice.drive
    }
    if (avoid !== undefined && danger && !inCover) {
      mind.clearAt = tick + Math.ceil((danger.eta + 0.075) * HZ)
      mind.escape = cmd.drive
    }
    // Respond to the last *visible identify readout*. Radar color or an
    // anonymous flag is insufficient evidence for a reversal.
    const reversed = !!(
      (p.banner || p.flag) &&
      threat?.chassis.returnHit === 'flagCarrier' &&
      (m?.shot.damage ?? 1) > 0
    )
    if (reversed && choice.fire && ready && m && !m.sticky && !m.chassis.ram && !p.banner) cmd.drop = true
    cmd.fire = !!(!reversed && choice.fire && ready && aim && foe && canRelease(aim, foe, skill))
    cmd.held = cmd.fire && !!m?.shot.repeat
    if (cmd.fire) {
      const rapid = skill.aim >= 0.9 && (aim?.bank || range < 35)
      const interval = skill.patience * (rapid ? 0.6 : 1) * (threat?.chassis.shield ? 0.65 : 1)
      mind.nextShot = tick + Math.round(HZ * interval * (0.74 + mind.random() * 0.53))
    }
    cmd.jump = leap && choice.jump && mind.random() < skill.dodge
    // Ground turn rate persists through a normal jump. Avoid committing
    // to a multi-second spin on takeoff. Wings can steer again in midair.
    if (cmd.jump && !m?.motion.air) cmd.turn = 0
    if (dist(mind.last, p) < 0.18 && Math.abs(mind.plan.drive) > 0.4 && p.grounded) mind.blocked++
    else mind.blocked = Math.max(0, mind.blocked - 1)
    if (mind.blocked > 4) {
      cmd.jump = leap
      mind.nextPlan = 0
      mind.blocked = 0
      mind.detour = tick + 27
    }
    if (mind.detour > tick && !inCover) {
      cmd.drive = -0.75
      cmd.turn = mind.bias % 2 ? 1 : -1
    }
    // The upper factory route includes two gaps. Line up on the ledge
    // and use the ordinary jump arc to set launch speed. Like any other
    // pilot the bot cannot change its velocity in the air.
    const next = mind.path[0]
    if (map.surface && leap && p.grounded && next && next.y > p.y + 1 && remaining < 37) {
      const impulse = catalog.physics.jump * (m?.motion.lift ?? 1)
      const gravity = map.gravity * (m?.motion.gravity ?? 1)
      const square = impulse * impulse - 2 * gravity * (next.y - p.y)
      if (square >= 0) {
        const time = (impulse + Math.sqrt(square)) / gravity
        const speed =
          catalog.physics.speed * (m?.motion.speed ?? 1) * (p.banner ? catalog.physics.carrySpeed : 1)
        const angle = wrap(angleTo(p, next) - p.yaw)
        cmd.jump = Math.abs(angle) < 0.024 && remaining <= speed * time
        cmd.drive = cmd.jump ? remaining / (speed * time) : 0
        cmd.turn = cmd.jump ? 0 : clamp(angle * 5, -1, 1)
      }
    }
    if (m?.motion.invert && rules.difficulty !== 'rookie') {
      cmd.drive *= -1
      cmd.turn *= -1
    }
    if (m?.use?.kind === 'door' && !cmd.drop && !inCover && tick >= mind.nextDoor) {
      // Wait for a measured marker. The future endpoint is not on the HUD.
      const destination = observed.door
      if (!destination) {
        if (!fight && remaining > 36 && Math.abs(delta) < 0.09 && p.grounded && cmd.drive > 0.5)
          cmd.use = true
      } else {
        const near = dist(destination, waypoint)
        if (!mind.portal || dist(destination, mind.portal) > 3) mind.parked = tick
        mind.portal = destination
        if (
          (near < 16 || dist(destination, p) > 52) &&
          near + 7 < remaining &&
          !observed.contacts.some((q) => dist(q, destination) < 7)
        )
          cmd.use = true
        else if (tick - mind.parked > HZ) cmd.drop = !m.sticky
      }
      if (cmd.use) mind.nextDoor = tick + skill.delay + skill.cadence
    }
    if (home && p.banner && rules.mode === 'relay' && observed.banners[0]?.charged) {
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
