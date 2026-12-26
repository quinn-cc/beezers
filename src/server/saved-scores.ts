import { normalizeCallsign } from '../shared/community.js'
import type { Pilot } from '../shared/types.js'

type Totals = Pick<Pilot, 'kills' | 'losses' | 'teamKills' | 'points' | 'assists' | 'scoreAdjustment'>
type SavedScore = { totals: Totals; until: number; account?: string }

// One history per room. Keep only scoreboard totals, never the tank, network
// identity, opponent IDs or equipment. A verified name cannot inherit a
// guest's score if the name was registered while the guest was away.
export class SavedScores {
  private readonly entries = new Map<string, SavedScore>()

  reset() {
    this.entries.clear()
  }

  expire(now: number) {
    // Entries are ordered by departure. Replacing one moves it to the end.
    for (const [key, record] of this.entries) {
      if (record.until > now) break
      this.entries.delete(key)
    }
  }

  save(p: Pilot, account?: string, now = performance.now()) {
    if (p.bot) return
    const key = normalizeCallsign(p.name)
    const { kills, losses, teamKills, points, assists, scoreAdjustment } = p
    this.entries.delete(key)
    if (!kills && !losses && !teamKills && !points && !assists && !scoreAdjustment) return
    this.entries.set(key, {
      totals: { kills, losses, teamKills, points, assists, scoreAdjustment },
      until: now + 600_000,
      account,
    })
  }

  restore(p: Pilot, account?: string, now = performance.now()) {
    if (p.bot) return false
    const key = normalizeCallsign(p.name)
    const record = this.entries.get(key)
    if (!record || record.account !== account) return false
    this.entries.delete(key)
    if (record.until <= now) return false
    Object.assign(p, record.totals)
    return true
  }
}
