import { angleTo, clear, dist, support, wrap } from '../shared/geometry.js'
import { basePosition } from '../shared/layout.js'
import { freeFlagSlot } from '../shared/flag-pairs.js'
import { at, hasTeam, HZ, type Arena, type XZ } from '../shared/types.js'
import type { Hazard } from './navigation.js'
import type { Contact, Observation } from './perception.js'
import type { Driver } from './sensors.js'
import { formationPoint, type Order, type Radio, type Role, type Sighting } from './squad.js'
import { leadGoal, recognized } from './tactics.js'

export interface Intent {
  role: Role
  reason: string
  target?: XZ
  watch?: XZ
  enemy?: Contact
  counter?: boolean
  collect?: string
  risks?: Hazard[]
}

function closest<T extends XZ>(p: XZ, options: T[], range = Infinity) {
  let found: T | undefined
  for (const c of options) {
    const d = dist(p, c)
    if (d < range) {
      found = c
      range = d
    }
  }
  return found
}

function routeRisks(p: Driver, sightings: Sighting[], tick: number, arena: Arena) {
  const risks: Hazard[] = []
  for (const s of sightings) {
    const shot = s.power && arena.catalog.flags[s.power]?.shot
    const priority = s.lost || s.beam || (shot && (shot.seek || shot.pierce || shot.kind === 'wave'))
    const fresh = 1 - (tick - s.tick) / (HZ * (priority ? 4 : 1.6))
    if ((!priority && !s.carrier) || fresh < 0.3 || dist(p, s) > 140 || risks.some((q) => dist(q, s) < 15))
      continue
    risks.push({
      x: s.x,
      z: s.z,
      radius: s.lost ? 23 : priority ? 31 : 16,
      weight: (priority ? 2.4 : 1.2) * fresh,
    })
    if (risks.length >= 4) break
  }
  return risks
}

export function strategy(
  p: Driver,
  view: Observation,
  radio: Radio,
  order: Order | undefined,
  shared: Sighting[],
  arena: Arena,
): Intent {
  const { rules, map, catalog } = arena
  const rivals = view.contacts.filter((c) => !c.friend && !c.shielded)
  const reports = [...radio.sightings, ...shared]
  const power = catalog.flags[p.flag]
  const capture = rules.mode === 'capture' && hasTeam(p.team, rules.mode)
  const relay = rules.mode === 'relay' && hasTeam(p.team, rules.mode)
  const idx = rules.teams.indexOf(p.team)
  const home = idx >= 0 ? basePosition(map, idx) : at(map.relay)
  if (p.teamFlag)
    return {
      role: 'carry',
      reason: p.teamFlag === p.team ? 'Return our flag' : 'Deliver the flag',
      risks: rules.mode === 'crown' ? undefined : routeRisks(p, reports, view.tick, arena),
    }

  // A real sighting is required to shoot. A teammate's radio report only
  // supplies a last known location and is cancelled by conflicting evidence.
  if (power?.sight.cloak === 'always' && !p.marked) {
    const laser = closest(
      p,
      rivals.filter((c) => c.beam || recognized(c, arena)?.shot.passCloaked),
    )
    if (laser)
      return {
        role: 'hunt',
        reason: 'Counter Laser with Cloaking',
        counter: true,
        enemy: laser,
        target: leadGoal(laser, p),
      }
    const last = closest(
      p,
      reports.filter(
        (s) =>
          (s.beam || (s.power && catalog.flags[s.power]?.shot.passCloaked)) &&
          view.tick - s.tick < 3 * HZ &&
          !view.contacts.some(
            (c) =>
              c.seen &&
              dist(c, s) < 8 &&
              (c.friend ||
                !c.carrying ||
                (c.identified !== undefined && !recognized(c, arena)?.shot.passCloaked)),
          ),
      ),
      190,
    )
    if (last && dist(p, last) > 7)
      return { role: 'hunt', reason: 'Investigate reported Laser', counter: true, target: last }
  }

  const role = order?.role
  const own = view.teamFlags.find((b) => b.team === p.team)
  if (capture && role === 'intercept' && own && (own.taken || own.dropped)) {
    const thief = rivals.find((c) => c.teamFlag === p.team)
    const base = thief ? rules.teams.indexOf(thief.team) : -1
    const target =
      thief && base >= 0
        ? formationPoint(thief, basePosition(map, base), Math.min(dist(p, thief) * 0.35, 33), 0, arena)
        : own
    return {
      role,
      reason: thief ? 'Cut off the flag thief' : 'Recover our flag',
      target,
      enemy: thief,
      collect: p.team,
    }
  }
  const courier = view.contacts.find((c) => c.friend && c.teamFlag && c.teamFlag !== p.team)
  const baton = relay ? view.teamFlags[0] : undefined
  const opponent = baton?.taken ? rivals.find((c) => c.teamFlag === baton.team) : undefined
  const ally = courier ?? (!opponent && order?.carrying ? order.partner : undefined)
  if (
    (capture || relay) &&
    (role === 'runner' || role === 'escort' || role === 'flank' || role === 'sniper' || !order) &&
    ally
  ) {
    const threat = closest(ally, rivals, role === 'flank' ? 42 : 74)
    const next =
      relay && !view.teamFlags[0]?.charged
        ? (order?.destination ??
          closest(
            ally,
            map.beacons.map((v) => at(v)),
          ) ??
          home)
        : home
    const advance = role === 'flank' ? 64 : Math.max(24, dist(p, ally) * 0.62)
    const receiver = !!baton?.charged && !p.flag && role === 'escort'
    const screen = formationPoint(
      ally,
      next,
      Math.min(receiver ? 11 : advance, dist(ally, next) * 0.85),
      receiver ? 0 : (order?.side ?? 1) * 13,
      arena,
    )
    return {
      role: role === 'sniper' ? role : 'escort',
      reason: threat ? 'Intercept a pursuer' : 'Cover the route home',
      target: threat ? leadGoal(threat, p) : screen,
      enemy: threat,
    }
  }
  // Relay has a single moving objective. Keep pressure on the *current*
  // cross even when no opponent can be associated with that dot.
  if (baton && order) {
    if (baton.taken) {
      const target = opponent ? leadGoal(opponent, p) : baton
      return { role: 'intercept', target, enemy: opponent, reason: 'Cut off the opposing relay' }
    }
    if (role === 'runner') return { role, reason: 'Take the baton', collect: '*' }
    const ahead = closest(baton, rivals, 48)
    if (ahead) return { role: 'escort', reason: 'Clear the baton', target: leadGoal(ahead, p), enemy: ahead }
    if (
      order.pickup &&
      freeFlagSlot(p, arena) &&
      dist(p, order.pickup) + dist(order.pickup, baton) < dist(p, baton) + 7
    )
      return { role: 'escort', reason: 'Arm on the way to the baton', target: order.pickup }
    return {
      role: 'escort',
      reason: 'Cover the baton',
      target: dist(p, baton) > 36 ? undefined : formationPoint(baton, home, 11, (order.side ?? 1) * 8, arena),
    }
  }
  if (role === 'runner') {
    const b = view.teamFlags.find((f) => f.team === order?.objective)
    // The human does not submit bot orders. A clear friendly approach
    // to the same pedestal is enough to yield the pickup and cover it.
    if (b && !b.taken && dist(p, b) < 38) {
      const lead = view.contacts.find(
        (q) =>
          q.friend &&
          q.seen &&
          !q.carrying &&
          !q.teamFlag &&
          dist(q, b) < 18 &&
          dist(q, b) + 5 < dist(p, b) &&
          (b.x - q.x) * q.vx + (b.z - q.z) * q.vz > 4 * dist(q, b),
      )
      if (lead)
        return {
          role: 'escort',
          reason: 'Let our teammate take the flag',
          target: formationPoint(lead, home, 16, 13, arena),
        }
    }
    if (b && !b.taken)
      return {
        role,
        reason: 'Take the flag',
        collect: b.team,
        target: capture ? (b.dropped ? b : basePosition(map, rules.teams.indexOf(b.team))) : undefined,
        risks: routeRisks(p, reports, view.tick, arena),
      }
    if (!capture || !own?.dropped) return { role, reason: 'Find the flag', collect: order?.objective }
  }
  if (role === 'guard') {
    const intruder = closest(home, rivals, 97)
    if (intruder) return { role, reason: 'Defend the base', target: leadGoal(intruder, p), enemy: intruder }
    const report = closest(
      home,
      reports.filter((s) => view.tick - s.tick < 2 * HZ),
      78,
    )
    if (report && dist(p, report) > 12) return { role, reason: 'Check the last sighting', target: report }
    if (order?.pickup && dist(home, order.pickup) < 85)
      return { role, reason: 'Arm the defense', target: order.pickup }
    const side = Math.floor(view.tick / (5 * HZ)) % 2 ? 1 : -1
    const center = at(map.relay)
    if (home.y > 1) {
      // Watch the approaches from alternating sides of the deck, clear
      // of the pedestal where a friendly carrier needs to arrive.
      const yaw = angleTo(home, center) + side
      const post = (d: number) => ({
        x: home.x + d * Math.sin(yaw),
        z: home.z - d * Math.cos(yaw),
        y: home.y,
      })
      const target = [11, 7, 4]
        .map(post)
        .find((q) => Math.abs(support(map, q) - home.y) < 0.1 && clear(map, q, 3, 2.4))
      return { role, reason: 'Patrol the approach', target: target ?? home, watch: center }
    }
    return {
      role,
      reason: 'Patrol the approach',
      target: formationPoint(home, center, power?.shot.kind === 'wave' ? 18 : 48, side * 19, arena),
      watch: center,
    }
  }
  if (
    order?.pickup &&
    freeFlagSlot(p, arena) &&
    !rivals.some((c) => dist(p, c) < 27) &&
    (!order.destination ||
      dist(p, order.pickup) + dist(order.pickup, order.destination) < dist(p, order.destination) + 20)
  ) {
    return { role: role ?? 'hunt', reason: 'Collect a reserved power', target: order.pickup }
  }
  if (order?.partner && (role === 'escort' || role === 'flank' || role === 'sniper')) {
    const partner = order.partner
    const threat = closest(partner, rivals, 65)
    if (threat) return { role, reason: 'Protect the runner', target: leadGoal(threat, p), enemy: threat }
    const site =
      order.destination ??
      closest(
        partner,
        view.teamFlags
          .filter((f) => !f.taken && f.team !== p.team)
          .map((f) => (capture && !f.dropped ? basePosition(map, rules.teams.indexOf(f.team)) : f)),
      ) ??
      at(map.relay)
    const flank = role === 'flank' || power?.sight.noBlip || radio.style === 'flanker'
    const front = Math.max(p.shield ? 36 : flank ? 30 : 18, dist(p, partner) * 0.72)
    const gap = dist(partner, site)
    const ahead = Math.min(front, gap * 0.86)
    const offset = gap < 42 ? 12 : flank ? 34 : 16
    return {
      role,
      reason: flank ? 'Draw fire from the side' : 'Clear the approach',
      target: formationPoint(partner, site, ahead, (order.side ?? 1) * offset, arena),
    }
  }
  if (!rivals.length) {
    const report = closest(
      p,
      reports.filter((s) => view.tick - s.tick < 2 * HZ && dist(p, s) > 10),
    )
    if (report && (rules.mode === 'skirmish' || rules.mode === 'solo'))
      return { role: 'hunt', reason: 'Check last contact', target: report }
  }
  if (rivals.length && (rules.mode === 'skirmish' || rules.mode === 'solo') && radio.style === 'hunter') {
    const retreating = closest(
      p,
      rivals.filter((q) => (q.x - p.x) * q.vx + (q.z - p.z) * q.vz > dist(p, q) * 8),
      110,
    )
    if (retreating)
      return { role: 'hunt', reason: 'Cut off a retreat', target: leadGoal(retreating, p), enemy: retreating }
  }
  if (
    rivals.length &&
    (rules.mode === 'skirmish' || rules.mode === 'solo') &&
    (power?.sight.noBlip || role === 'flank')
  ) {
    const foe = closest(p, rivals)!
    const d = dist(p, foe)
    if (d > 55 && (foe.facing === undefined || Math.abs(wrap(angleTo(foe, p) - foe.facing)) < 1.2))
      return {
        role: 'flank',
        reason: 'Approach outside the firing lane',
        target: formationPoint(foe, p, 18, (order?.side ?? 1) * 38, arena),
      }
  }
  return {
    role: role ?? (power?.shot.seek ? 'sniper' : capture || relay ? 'runner' : 'hunt'),
    reason: 'Follow the objective',
  }
}
