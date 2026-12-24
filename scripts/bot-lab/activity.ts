import type { Match } from '../../src/server/match.js'
import { HZ, type Pilot } from '../../src/shared/types.js'

function counters() {
  return {
    live: 0,
    stalled: 0,
    carrying: 0,
    stalledCarrying: 0,
    shots: 0,
    jumps: 0,
    takeoffs: 0,
    missileTakeoffs: 0,
    landings: 0,
    elevated: 0,
    lostAirborne: 0,
    lostOnLanding: 0,
    missileRoofs: 0,
    takes: 0,
    recoveries: 0,
    returns: 0,
    charges: 0,
    deliveries: 0,
  }
}

export type Activity = ReturnType<typeof counters>

// Passive, post-tick telemetry for course and loadout trials. An anchor resets
// on movement over 2 m or death. Count live samples beyond four seconds at
// that anchor, including drivers who deliberately wait or turn in place.
export function activity(game: Match, seats: Pilot[][]) {
  const totals = seats.map(counters)
  const pilots = new Map(
    seats.flatMap((group, i) =>
      group.map((p) => {
        const anchor = {
          p,
          tally: totals[i],
          x: 0,
          y: 0,
          z: 0,
          since: -1,
          launch: undefined as number | undefined,
          missile: false,
          landed: -Infinity,
        }
        return [p.id, anchor] as const
      }),
    ),
  )
  function land(who: NonNullable<ReturnType<typeof pilots.get>>, y: number) {
    if (who.launch === undefined) return
    who.tally.landings++
    if (y > who.launch + 1) {
      who.tally.elevated++
      if (who.missile) who.tally.missileRoofs++
    }
    who.launch = undefined
    who.landed = game.frame.tick
  }
  function sample() {
    const { tick, events } = game.frame
    for (const e of events) {
      const who = pilots.get(e.who)
      if (!who) continue
      const { p, tally } = who
      if (e.kind === 'fire') tally.shots++
      if (e.kind === 'launch') {
        tally.jumps++
        if (who.launch === undefined && e.info !== '@lift') {
          who.launch = e.y
          who.missile = !!game.catalog.flags[e.info ?? '']?.shot.seek
          tally.takeoffs++
          if (who.missile) tally.missileTakeoffs++
        }
        who.landed = -Infinity
      }
      if (e.kind === 'land') land(who, e.y)
      if (e.kind === 'blast' || e.kind === 'spawn') {
        if (e.kind === 'blast' && e.info !== 'capture' && e.info !== 'moderated') {
          if (who.launch !== undefined) tally.lostAirborne++
          if (tick - who.landed <= HZ) tally.lostOnLanding++
        }
        who.launch = undefined
        who.landed = -Infinity
      }
      if (e.kind === 'take') {
        if (e.team === p.team) tally.recoveries++
        else tally.takes++
      }
      if (e.kind === 'return') tally.returns++
      if (e.kind === 'charge') tally.charges++
      if (e.kind === 'score') tally.deliveries++
      if (e.kind === 'spawn') who.since = -1
    }
    // A gentle touchdown need not make a landing sound.
    for (const who of pilots.values())
      if (who.launch !== undefined && who.p.hp && who.p.grounded) land(who, who.p.y)
    if ((tick - 1) % (HZ / 4)) return
    for (const anchor of pilots.values()) {
      const { p, tally } = anchor
      if (!p.hp) {
        anchor.since = -1
        continue
      }
      tally.live++
      if (p.teamFlag) tally.carrying++
      if (anchor.since < 0 || Math.hypot(p.x - anchor.x, p.y - anchor.y, p.z - anchor.z) > 2) {
        anchor.x = p.x
        anchor.y = p.y
        anchor.z = p.z
        anchor.since = tick
      } else if (tick - anchor.since >= 4 * HZ) {
        tally.stalled++
        if (p.teamFlag) tally.stalledCarrying++
      }
    }
  }
  return { totals, sample }
}

export function sumActivity(rows: readonly { activity?: Activity[] }[]) {
  if (!rows.some((row) => row.activity)) return
  const totals = [counters(), counters()]
  const keys = Object.keys(totals[0]) as (keyof Activity)[]
  for (const { activity } of rows) {
    if (activity?.length !== 2) throw Error('Incomplete course telemetry')
    for (const [side, data] of activity.entries()) {
      for (const key of keys) totals[side][key] += data[key]
    }
  }
  return totals
}
