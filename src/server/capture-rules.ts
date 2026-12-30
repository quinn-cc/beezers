import { HZ, type Pilot, type TeamFlag } from '../shared/types.js'
import type { State } from './state.js'

type Sides = { attackers: number; defenders: number }
type Duel = { mode: '1v1' } | { mode: '2v1'; larger: string }
type Roster = { sides: Sides; since: number }

// MyBZFlag's ctfOverseer uses the size of the two teams involved in the cap.
// These are personal score adjustments, separate from the team's one capture.
export function capturePoints({ attackers: a, defenders: b }: Sides) {
  if (!b) return 0
  return a / b <= 1.34 ? 3 * b + 8 * (b - a) : -5 * (a - b)
}

export class CaptureRules {
  private readonly counts = new Map<string, number>()
  private readonly runs = new WeakMap<TeamFlag, Roster[]>()
  private readonly bonus
  private readonly duels
  private duel?: Duel
  private announced = ''

  constructor(private readonly s: State) {
    this.bonus = s.map.plugins?.includes('capture-bonus')
    this.duels = s.rules.teams.length === 2 && s.map.plugins?.includes('duel-flags')
  }

  private sides(team: string, opponent: string) {
    return { attackers: this.counts.get(team) ?? 0, defenders: this.counts.get(opponent) ?? 0 }
  }

  // Keep the lineup from ten seconds before the cap (or the grab if more
  // recent). A second departure must not extend the first grace period.
  private recentRun(flag: TeamFlag) {
    const run = this.runs.get(flag)
    if (run) {
      const cutoff = this.s.frame.tick - 10 * HZ
      while (run.length > 1 && run[1].since <= cutoff) run.shift()
    }
    return run
  }

  rosterChanged() {
    // Count seats, including bots and respawning drivers. Observers and
    // clients still choosing a team have no pilot in the simulation.
    this.counts.clear()
    for (const p of this.s.frame.pilots) this.counts.set(p.team, (this.counts.get(p.team) ?? 0) + 1)
    if (this.duels) {
      const [first, second] = this.s.rules.teams
      const a = this.counts.get(first),
        b = this.counts.get(second)
      if (a === 1 && b === 1) this.duel = { mode: '1v1' }
      else if (a === 2 && b === 1) this.duel = { mode: '2v1', larger: first }
      else if (a === 1 && b === 2) this.duel = { mode: '2v1', larger: second }
      else this.duel = undefined
    }
    if (!this.bonus) return
    for (const flag of this.s.frame.teamFlags) {
      const carrier = this.s.player(flag.owner)
      if (!carrier || carrier.team === flag.team) continue
      this.recentRun(flag)?.push({ sides: this.sides(carrier.team, flag.team), since: this.s.frame.tick })
    }
  }

  // Report the final roster after any bot substitutions. New spectators
  // also need the current rule, without repeating it for everyone else.
  announceMode(joining?: (text: string) => void) {
    if (!this.duels) return
    const message =
      this.duel?.mode === '1v1'
        ? '1v1 mode! Shooting down your opponent resets all your power flags.'
        : this.duel
          ? '2v1 mode! ' +
            this.s.catalog.teams[this.duel.larger].name +
            ' players lose all their power flags when they shoot down the solo player. The solo player keeps theirs.'
          : ''
    if (this.announced !== message) {
      this.announced = message
      this.s.announce?.(
        message || 'Normal mode. Shooting down an opponent no longer resets your power flags.',
      )
    } else if (message) joining?.(message)
  }

  resetOnKill(p: Pilot, victim: Pilot) {
    if (!p.flag || !this.duel || (this.duel.mode === '2v1' && p.team !== this.duel.larger)) return false
    if (!this.s.rules.teams.includes(p.team) || !this.s.rules.teams.includes(victim.team)) return false
    this.s.tell?.(
      p.id,
      this.duel.mode +
        ' mode! Your ' +
        this.s.catalog.flags[p.flag].name +
        (p.pair ? ' flags' : ' flag') +
        ' reset because you shot ' +
        victim.name +
        '.',
    )
    return true
  }

  grabbed(flag: TeamFlag, p: Pilot) {
    if (!this.bonus || flag.team === p.team) return
    const sides = this.sides(p.team, flag.team)
    this.runs.set(flag, [{ sides, since: this.s.frame.tick }])
    const delta = capturePoints(sides)
    if (delta <= 0)
      this.s.tell?.(
        p.id,
        delta
          ? 'Unfair capture! ' +
              sides.attackers +
              'v' +
              sides.defenders +
              ' would cost you ' +
              -delta +
              ' points.'
          : 'No defenders. Capturing this flag earns no personal points.',
      )
  }

  captured(flag: TeamFlag, p: Pilot) {
    if (!this.bonus) return
    const before = this.recentRun(flag)?.[0].sides
    const current = this.sides(p.team, flag.team)
    // Protect a fair bonus against last-second quits and joins. Never use
    // an earlier disadvantage to penalize a team that is now balanced.
    const sides = before && capturePoints(before) > Math.max(0, capturePoints(current)) ? before : current
    const delta = capturePoints(sides)
    if (delta) p.scoreAdjustment = (p.scoreAdjustment ?? 0) + delta
    const score =
      delta > 0
        ? '+' + delta + ' capture bonus'
        : delta < 0
          ? delta + ' unfair capture penalty'
          : 'no defenders, no bonus'
    const matchup = sides.attackers + 'v' + sides.defenders
    this.s.announce?.(
      p.name +
        ' captured the ' +
        this.s.catalog.teams[flag.team].name +
        ' flag (' +
        matchup +
        (sides === before ? ' before the teams changed' : '') +
        '). ' +
        score +
        '.',
    )
  }
}
