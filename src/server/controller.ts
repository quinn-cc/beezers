import { escapeDrive } from './evasion.js'
import { drivesThrough, freeFlagSlot } from '../shared/flag-pairs.js'
import { courierJump, deckExit } from './courier.js'
import { basePosition, onBase } from '../shared/layout.js'
import { hullClear, outline } from '../shared/hull.js'
import { rogue } from '../shared/teams.js'
import { angleTo, clamp, dist, distanceTo, wrap, randomSeed } from '../shared/geometry.js'
import { at, HZ, neutral, type Commands, type Arena, type Position, type XZ } from '../shared/types.js'
import { extents, insideCover } from '../shared/motion.js'
import { areaRadius } from '../shared/shots.js'
import { exposed, navigation, type Hazard } from './navigation.js'
import { Coordinator, Radio } from './squad.js'
import { strategy, type Intent } from './strategy.js'
import { dodgeOnRoad, escapeJump, landingRisk, steerFlight, Trial } from './maneuvers.js'
import { Lookout, lookout } from './perch.js'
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
    radio: new Radio(name, bias),
    lookout: new Lookout(),
    intent: undefined as Intent | undefined,
    destination: undefined as XZ | undefined,
    enemy: undefined as XZ | undefined,
    landing: undefined as Position | undefined,
    maneuver: '',
    path: [] as Position[],
    anchor: { x: p.x, z: p.z, tick: 0 },
    via: undefined as { point: Position; until: number } | undefined,
    target: { x: p.x, z: p.z },
    nextPlan: 0,
    last: { x: p.x, z: p.z, yaw: p.yaw },
    blocked: 0,
    detour: 0,
    detourDrive: 0,
    nextArc: 0,
    bias,
    nextIdentify: 0,
    nextDoor: 0,
    focus: '',
    nextShot: 0,
    clearAt: 0,
    escape: 0,
    escapeTurn: 0,
    reversing: false,
    random: randomSeed((bias + 1) * 8675309),
  }
}
type Memory = ReturnType<typeof memory>

export class Controller {
  private readonly grid
  readonly coordinator: Coordinator
  constructor(private readonly arena: Arena) {
    this.grid = navigation(arena.map)
    this.coordinator = new Coordinator(arena)
  }
  private goal(p: Driver, rivals: Contact[], allies: Contact[], mind: Memory, view: Observation): XZ {
    const { map, rules } = this.arena
    const { teamFlags } = view
    const own = teamFlags.find((b) => b.team === p.team)
    const home = p.team === rogue ? at(map.relay) : basePosition(map, rules.teams.indexOf(p.team))
    const carried = teamFlags.find((b) => b.team === p.teamFlag)
    if (carried && p.teamFlag) {
      // A dropped home flag can be picked up *inside* its own base.
      // To return it we must first carry it off the pedestal.
      if (
        rules.mode === 'capture' &&
        p.teamFlag === p.team &&
        p.grounded &&
        onBase(map, rules.teams.indexOf(p.team), p)
      )
        return at(map.relay)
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
      const b = teamFlags[0]
      if (b?.taken && rules.mode === 'relay' && allies.some((t) => t.teamFlag === b.team)) {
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
      // A radar cross has no floor. On a bridge over the neutral
      // pickup, try the public ground-level spawn if the dot overlaps
      // it. A visible flag or observed carrier still gives better data.
      if (b && !b.taken && b.y === undefined && p.y > 1.1 && distanceTo(b, map.relay) < 2.66)
        return at(map.relay)
      if (b) return b
    }
    if (rules.mode === 'capture' && p.team !== rogue) {
      const returning = allies.some((c) => c.teamFlag === p.team)
      const urgent = own && !returning && (own.taken || own.dropped)
      if (urgent && dist(p, own) < 89) {
        const runner = rivals.find((v) => v.teamFlag === own.team)
        return runner ? leadGoal(runner, p) : own
      }
      const courier = allies.find((t) => t.teamFlag && t.teamFlag !== p.team)
      if (courier && dist(p, courier) < 78) {
        const threat = closest(courier, rivals)
        if (threat && dist(threat, courier) < 85) return leadGoal(threat, p)
        return { x: 0.75 * courier.x + 0.25 * home.x, z: 0.75 * courier.z + 0.25 * home.z }
      }
      const choices = teamFlags.filter((b) => b.team !== p.team && !b.taken)
      let best = Infinity,
        pick: XZ | undefined
      for (const b of choices) {
        // A home marker can be clipped by the radar edge. Its pedestal
        // is on the public map. A dropped flag still uses the observed dot.
        const site = b.dropped ? b : basePosition(map, rules.teams.indexOf(b.team))
        const enemy = closest(site, rivals)
        const cost =
          dist(p, site) +
          (enemy ? Math.max(0, 47 - dist(site, enemy)) * 0.55 : 0) +
          15 * Math.abs(wrap(angleTo(p, site) - p.yaw))
        if (cost < best) {
          best = cost
          pick = site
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

  private route(p: Driver, mind: Memory, target: XZ, tick: number, risks: Hazard[] = []) {
    const flight = this.arena.catalog.flags[p.flag]?.motion
    const { maxSlope } = this.arena.catalog.physics
    if (!p.grounded || dist(p, mind.anchor) > 2.5) {
      mind.anchor = { x: p.x, z: p.z, tick }
      mind.via = undefined
    }
    if (p.zoned || drivesThrough(flight)) return target
    if (this.grid.direct(p, target, maxSlope) && !exposed(p, target, risks)) {
      mind.path = []
      mind.via = undefined
      mind.nextPlan = 0
      return target
    }
    // A moving objective can alternate the shortest route around a wall
    // faster than we can turn. Finish turning toward one clear waypoint.
    if (mind.via && tick < mind.via.until && !exposed(p, mind.via.point, risks)) return mind.via.point
    if (tick >= mind.nextPlan || dist(target, mind.target) > 14) {
      mind.path = this.grid.route(p, target, maxSlope, risks)
      mind.target = { x: target.x, z: target.z }
      mind.nextPlan = tick + HZ + (mind.bias % 13)
    }
    while (mind.path.length && Math.abs(mind.path[0].y - p.y) < 2 && dist(mind.path[0], p) < 2.75)
      mind.path.shift()
    for (let i = Math.min(mind.path.length - 1, 12); i > 0; i--) {
      if (this.grid.direct(p, mind.path[i], maxSlope) && !exposed(p, mind.path[i], risks)) {
        mind.path.splice(0, i)
        break
      }
    }
    const first = mind.path[0]
    if (
      first &&
      tick - mind.anchor.tick > HZ * 1.4 &&
      dist(p, first) > 3 &&
      this.grid.direct(p, first, maxSlope)
    )
      mind.via = { point: first, until: tick + 3 * HZ }
    return first ?? target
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
    const { order, shared } = this.coordinator.receive(mind.radio, p, observed)
    const intent = strategy(p, observed, mind.radio, order, shared, this.arena)
    if (intent.role !== mind.intent?.role) {
      mind.nextPlan = 0
      mind.anchor = { x: p.x, z: p.z, tick }
      mind.via = undefined
    }
    mind.intent = intent
    if (p.grounded) {
      if (tick >= mind.clearAt) mind.maneuver = ''
      mind.landing = undefined
    }
    const foe = trackTarget(p, rivals, mind.focus, age, skill, this.arena, intent.enemy)
    mind.enemy = foe && { x: foe.x, z: foe.z }
    const cmd = neutral()
    const m = catalog.flags[p.flag]
    const portalAttack = foe?.zoned && m?.use?.kind === 'door' && m.use.hitZoned
    const inCover = insideCover(p, this.arena)
    const hunting = rules.mode === 'skirmish' || (p.team === rogue && rules.mode !== 'crown')
    const home = p.team === rogue ? undefined : map.bases[rules.teams.indexOf(p.team)]
    let target = intent.target ?? this.goal(p, rivals, allies, mind, observed)
    // Our dropped flag needs the same free slot as a rival's flag.
    const approaching =
      !hunting &&
      !p.teamFlag &&
      !intent.counter &&
      observed.teamFlags.some(
        (b) =>
          !b.taken &&
          (b.team !== p.team || b.dropped) &&
          dist(p, b) < 24 &&
          (!order || intent.collect === b.team),
      )
    if (
      m &&
      !m.sticky &&
      !inCover &&
      ((approaching && !freeFlagSlot(p, this.arena)) ||
        m.chassis.blank ||
        (m.shot.effect === 'steal' && !foe && rivals.some((q) => q.seen && !q.carrying && !q.marked)) ||
        (p.zoned &&
          rivals.some((q) => q.seen && recognized(q, this.arena)?.motion.traverse !== 'gate') &&
          this.grid.direct(p, target, catalog.physics.maxSlope)))
    )
      cmd.drop = true
    if (m?.sticky && !p.teamFlag) {
      const wash = closest(
        p,
        map.pads.filter((v) => v.kind === 'wash').map((v) => at(v.at)),
      )
      if (wash && dist(p, wash) < 30) target = wash
    } else if (freeFlagSlot(p, this.arena) && !p.teamFlag && !approaching && !order) {
      const opening =
        rules.mode === 'capture' && rules.minutes > 0 && rules.minutes * 60 - observed.seconds < 6
      const along = dist(p, target)
      const f = closest(
        p,
        observed.flags.filter((q) => {
          if (q.identified === p.flag) return false
          if (!mind.radio.canCollect(p, q, observed.tick)) return false
          if (dist(p, q) > 25 || !this.grid.direct(p, q, catalog.physics.maxSlope)) return false
          if (opening && allies.some((a) => dist(a, q) < 55)) return false
          return dist(p, q) + dist(q, target) < along + 7 && Math.abs(wrap(angleTo(p, q) - p.yaw)) < 1.44
        }),
      )
      if (f) target = f
    }
    const leap = !inCover && canLeap(p, this.arena)
    if (!m?.shot.seek || cmd.drop) mind.lookout.site = undefined
    else if (!p.grounded && mind.landing && mind.lookout.site) {
      intent.role = 'sniper'
      intent.reason = 'Reach the firing position'
    }
    const perch =
      m?.shot.seek &&
      !cmd.drop &&
      !p.teamFlag &&
      intent.role !== 'intercept' &&
      (intent.role !== 'runner' || (!order && dist(p, target) > 65))
        ? lookout(p, mind.lookout, tick, rivals, observed, this.arena, leap)
        : undefined
    if (perch) {
      intent.role = 'sniper'
      intent.reason = perch.holding
        ? 'Cover the firing lane'
        : perch.drive !== undefined
          ? 'Line up a rooftop jump'
          : 'Reach a firing position'
      target = perch.target
    }
    mind.destination = { x: target.x, z: target.z }
    mind.radio.destination = target
    const directPerch = perch && (perch.drive !== undefined || perch.holding || p.y > 0.25)
    if (directPerch) mind.path = []
    const waypoint = directPerch ? target : this.route(p, mind, target, tick, intent.risks)
    const remaining = dist(p, waypoint)
    let desired = angleTo(p, waypoint)
    const aim = foe && estimateAim(p, foe, allies, age, skill, this.arena)
    const threat = foe && recognized(foe, this.arena)
    // A held trigger can continue across decisions while the reticle
    // stays on target. The ordinary slot and shot interval rules still
    // govern each round. Reacquiring the target takes the usual pause.
    const aligned = !!(m?.shot.repeat && aim && foe && wantsShot(aim, foe))
    const continuing = aligned && !!mind.plan.held
    const ready = !p.cooldown && !inCover && !cmd.drop && (tick >= mind.nextShot || continuing)
    const range = aim?.range ?? Infinity
    let fight = false
    if (foe && aim) {
      const must =
        (hunting && (intent.role !== 'flank' || range < 51)) ||
        perch?.holding ||
        intent.enemy === foe ||
        foe.teamFlag === p.team ||
        (rules.mode === 'capture' && home && distanceTo(p, home) < 72) ||
        (foe.marked && rules.mode === 'crown')
      const arc = Math.abs(wrap(aim.heading - desired))
      fight =
        perch?.drive === undefined &&
        !p.teamFlag &&
        !approaching &&
        range > 2 &&
        !aim.obstructed &&
        !inCover &&
        (!intent.counter || intent.enemy === foe || range < 19) &&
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

    const watching =
      !fight &&
      !perch &&
      intent.watch &&
      dist(p, target) < 3 &&
      (!('y' in target) || typeof target.y !== 'number' || Math.abs(target.y - p.y) < 1)
    if (watching) desired = angleTo(p, intent.watch!)
    let delta = wrap(desired - p.yaw)
    const reverse =
      !watching &&
      !fight &&
      (!hunting || !!m?.chassis.ram || !!mind.path.length || remaining < 18) &&
      !inCover &&
      Math.abs(delta) > (mind.reversing ? 1.91 : 2.39) &&
      (remaining < 43 || (!!p.teamFlag && remaining < 75))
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
    cmd.drive = watching ? 0 : approach * correction * (reverse ? -1 : 1)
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
    if (holding && avoid === undefined) cmd.turn = mind.escapeTurn
    // Close with a burst weapon or a shield. Leave room to fire the
    // next salvo with a beam or a missile. A defence always takes priority.
    if (
      fight &&
      m &&
      !threat?.chassis.ram &&
      !wave &&
      !holding &&
      avoid === undefined &&
      Math.abs(delta) < 0.34 &&
      p.grounded &&
      !perch
    ) {
      if (intent.counter || (m.shot.repeat && range > 28) || (p.shield && intent.role === 'escort'))
        cmd.drive = 1
      else if (m.shot.passCloaked && range > 62) cmd.drive = ready ? 0.15 : -0.26
      else if (m.shot.seek && range < catalog.physics.shotSpeed * 0.75) cmd.drive = -0.5
      else if (m.shot.through && foe && !foe.seen && range < 64) cmd.drive = 0
    }
    // Respond to the last *visible identify readout*. Radar color or an
    // anonymous flag is insufficient evidence for a reversal.
    const reversed = !!(
      (p.teamFlag || p.flag) &&
      threat?.chassis.returnHit === 'flagCarrier' &&
      (m?.shot.damage ?? 1) > 0
    )
    if (reversed && choice.fire && ready && m && !m.sticky && !m.chassis.ram && !p.teamFlag) cmd.drop = true
    cmd.fire = !!(
      !portalAttack &&
      !reversed &&
      choice.fire &&
      ready &&
      aim &&
      foe &&
      canRelease(aim, foe, skill)
    )
    cmd.held = cmd.fire && aligned
    if (cmd.fire) {
      const rapid = skill.aim >= 0.9 && (aim?.bank || range < 35)
      const interval = skill.patience * (rapid ? 0.6 : 1) * (threat?.chassis.shield ? 0.65 : 1)
      mind.nextShot = tick + Math.round(HZ * interval * (0.74 + mind.random() * 0.53))
      // Bolts inherit our velocity after movement on the firing tick.
      // Close a short, straight exchange at speed. Preserve the original
      // lead on crossings, and never accelerate into an observed return.
      if (
        fight &&
        p.grounded &&
        aim?.closeShot &&
        m?.shot.kind !== 'beam' &&
        (!allies.length || (!rules.friendlyFire && !m?.shot.allowFriendlyTransfer)) &&
        !ram &&
        !wave &&
        !danger &&
        !holding &&
        !closestThreat(p, observed, age, this.arena, 1)
      )
        cmd.drive = 1
    }
    // A learned jump request still needs a threat. A route can also
    // request a deliberate traversal below, independently of combat.
    const combatJump = leap && choice.jump && (imminent || (!!danger && danger.eta <= 0.5))
    cmd.jump = combatJump && !p.grounded && !m?.motion.air && mind.random() < skill.dodge
    // Ground turn rate persists through a normal jump. Avoid committing
    // to a multi-second spin on takeoff. Wings can steer again in midair.
    if (cmd.jump && !m?.motion.air) cmd.turn = 0
    // A tread against a wall can stop rotation even at zero throttle.
    // Compare the last command with cockpit feedback before giving up a
    // route. A normal pivot or a stationary gunner is making no such error.
    const jammed =
      Math.abs(mind.plan.drive) > 0.25 ||
      (Math.abs(mind.plan.turn) > 0.3 && Math.abs(wrap(p.yaw - mind.last.yaw)) < 0.004)
    if (jammed && dist(mind.last, p) < 0.16 && p.grounded && !inCover) mind.blocked++
    else mind.blocked = 0
    if (
      !fight &&
      !cmd.jump &&
      tick >= mind.detour &&
      !danger &&
      !holding &&
      (remaining < 8 || mind.blocked > 4)
    ) {
      const exit = deckExit(p, waypoint, this.arena)
      if (exit) {
        mind.detourDrive = exit.drive
        mind.detour = tick + exit.ticks
        mind.nextPlan = 0
        mind.blocked = 0
      }
    }
    if (mind.blocked > 4 && tick >= mind.detour && avoid === undefined && !holding && !combatJump) {
      const hull = outline(p.yaw, extents(m?.motion))
      const space = (direction: number) => {
        for (const step of [0.65, 2.25, 4.5]) {
          const x = p.x + direction * step * Math.sin(p.yaw)
          const z = p.z - direction * step * Math.cos(p.yaw)
          if (!hullClear(map, { x, y: p.y, z }, hull)) return step
        }
        return Infinity
      }
      const forward = space(1),
        back = space(-1)
      mind.detourDrive = forward > back || (forward === back && mind.plan.drive < 0) ? 0.5 : -0.5
      if (Math.max(forward, back) < 1) cmd.jump = leap
      mind.nextPlan = 0
      mind.blocked = 0
      mind.detour = tick + Math.round(HZ * 0.36)
    }
    if (mind.detour > tick && !inCover && avoid === undefined && !holding) {
      cmd.drive = mind.detourDrive
      cmd.turn = 0
    }
    if (
      p.teamFlag &&
      skill.aim >= 0.8 &&
      leap &&
      !cmd.jump &&
      avoid === undefined &&
      !holding &&
      tick >= mind.nextArc &&
      tick >= mind.detour &&
      (!danger || danger.eta > 0.72)
    ) {
      mind.nextArc = tick + Math.round(HZ * 0.22)
      const arc = courierJump(p, waypoint, rivals, this.arena)
      if (arc) {
        cmd.jump = true
        cmd.drive = arc.drive
        cmd.turn = arc.turn
      }
    }
    // The upper factory route includes two gaps. Line up on the ledge
    // and use the ordinary jump arc to set launch speed. Like any other
    // pilot the bot cannot change its velocity in the air.
    const next = mind.path[0]
    if (
      map.surface &&
      leap &&
      p.grounded &&
      next &&
      next.y > p.y + 1 &&
      remaining < 37 &&
      !holding &&
      avoid === undefined
    ) {
      const impulse = catalog.physics.jump * (m?.motion.lift ?? 1)
      const gravity = map.gravity * (m?.motion.gravity ?? 1)
      const square = impulse * impulse - 2 * gravity * (next.y - p.y)
      if (square >= 0) {
        const time = (impulse + Math.sqrt(square)) / gravity
        const speed =
          catalog.physics.speed * (m?.motion.speed ?? 1) * (p.teamFlag ? catalog.physics.carrySpeed : 1)
        const angle = wrap(angleTo(p, next) - p.yaw)
        cmd.jump = Math.abs(angle) < 0.024 && remaining <= speed * time
        cmd.drive = cmd.jump ? remaining / (speed * time) : 0
        cmd.turn = cmd.jump ? 0 : clamp(angle * 5, -1, 1)
      }
    }
    if (perch && !holding && avoid === undefined) {
      if (perch.holding) cmd.drive = 0
      else if (perch.drive !== undefined) {
        const angle = wrap(angleTo(p, perch.target) - p.yaw)
        cmd.jump = Math.abs(angle) < 0.019
        cmd.drive = cmd.jump ? perch.drive : 0
        cmd.turn = cmd.jump ? 0 : clamp(angle * 6, -1, 1)
        cmd.fire = cmd.use = cmd.held = false
      }
    }
    // Final authority over scripted, learned and traversal commands alike.
    // Recheck the selected throttle after aiming or avoiding an obstacle.
    if (!p.grounded && m?.motion.air && !cmd.drop) {
      // Other drivers keep launch velocity automatically. Wings needs
      // the actual throttle and turn held all the way to the chosen roof.
      if (mind.landing) {
        cmd.drive = mind.plan.drive
        cmd.turn = mind.plan.turn
      }
      if (danger && danger.eta <= 0.5 && !p.protected && !p.shield) {
        const trial = new Trial(p, this.arena, observed, age)
        const glide = steerFlight(trial, cmd.drive, cmd.turn, rivals, this.arena)
        const arc =
          glide ??
          (leap && mind.random() < skill.dodge
            ? escapeJump(trial, p, waypoint, rivals, this.arena, cmd.drive)
            : undefined)
        if (arc) {
          cmd.drive = arc.drive
          cmd.turn = arc.turn
          cmd.jump = arc.jump
          mind.landing = arc.landing
          mind.maneuver = arc.jump ? 'Jump again' : 'Steer in flight'
        }
      }
    } else if (p.grounded && !p.protected && !p.shield && !inCover) {
      const crossing =
        observed.incoming.length && avoid === undefined
          ? closestThreat(p, observed, age, this.arena, cmd.drive)
          : undefined
      const urgent =
        crossing && crossing.eta <= 0.5 ? crossing : danger && danger.eta <= 0.5 ? danger : undefined
      if (urgent || imminent) {
        const trial = new Trial(p, this.arena, observed, age)
        const ground = !imminent && dodgeOnRoad(trial, cmd.drive, cmd.turn, avoid)
        if (ground && urgent) {
          Object.assign(cmd, ground)
          mind.clearAt = tick + Math.ceil((urgent.eta + 0.075) * HZ)
          mind.escape = ground.drive
          mind.escapeTurn = ground.turn
          mind.maneuver = ground.turn
            ? 'Turn clear'
            : ground.drive === 0
              ? 'Brake'
              : ground.drive < 0
                ? 'Reverse'
                : 'Drive clear'
        } else if (leap && mind.random() < skill.dodge) {
          const escape = escapeJump(trial, p, waypoint, rivals, this.arena, cmd.drive)
          if (escape) {
            cmd.drive = escape.drive
            cmd.turn = escape.turn
            cmd.jump = true
            mind.clearAt = 0
            mind.landing = escape.landing
            mind.maneuver = 'Evade by jumping'
          }
        }
      }
    }
    if (cmd.jump && p.grounded && !mind.landing) {
      const arc = new Trial(p, this.arena, observed, age).jump(cmd.drive, cmd.turn)
      const missed =
        perch?.drive !== undefined &&
        (!arc ||
          dist(arc.landing, perch.target) > 2.25 ||
          Math.abs(arc.landing.y - (mind.lookout.site?.point.y ?? p.y)) > 0.25)
      if (!arc || missed || landingRisk(arc.landing, rivals, this.arena) > 68) {
        cmd.jump = false
        if (perch?.drive !== undefined) {
          cmd.drive = 0
          mind.lookout.site = undefined
        }
      } else {
        mind.landing = arc.landing
        mind.maneuver = perch?.drive !== undefined ? 'Jump to firing position' : 'Jump along route'
      }
    }
    if (m?.motion.invert && rules.difficulty !== 'rookie') {
      cmd.drive *= -1
      cmd.turn *= -1
    }
    if (m?.use?.kind === 'door' && !cmd.drop && !inCover && tick >= mind.nextDoor) {
      // Wait for a measured marker. The future endpoint is not on the HUD.
      const destination = observed.door
      if (portalAttack) {
        // A second use would warp us into the path we just aimed.
        if (!destination && aim && foe && wantsShot(aim, foe) && canRelease(aim, foe, skill)) cmd.use = true
      } else if (!destination) {
        if (!fight && remaining > 36 && Math.abs(delta) < 0.09 && p.grounded && cmd.drive > 0.5)
          cmd.use = true
      } else {
        const near = dist(destination, waypoint)
        if (
          (near < 16 || dist(destination, p) > 52) &&
          near + 7 < remaining &&
          !observed.contacts.some((q) => dist(q, destination) < 7)
        )
          cmd.use = true
      }
      if (cmd.use) mind.nextDoor = tick + skill.delay + skill.cadence
    }
    if (home && p.teamFlag && rules.mode === 'relay' && observed.teamFlags[0]?.charged) {
      cmd.pass = allies.some(
        (q) =>
          q.seen &&
          !q.teamFlag &&
          !q.carrying &&
          distanceTo(q, home) + 5 < distanceTo(p, home) &&
          dist(q, p) < 15 &&
          Math.abs(wrap(angleTo(p, q) - p.yaw)) < 0.11 &&
          this.grid.direct(p, q, catalog.physics.maxSlope),
      )
    }
    mind.last = { x: p.x, z: p.z, yaw: p.yaw }
    mind.plan = cmd
    return cmd
  }
}
