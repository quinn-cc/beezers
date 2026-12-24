import type { Pacing } from '../../src/client/frame-rate.js'

// Keep timing math independent of the native canvas and Vulkan loader.
export interface SubmissionTimes {
  total: number
  fence: number
  acquire: number
  present: number
}

// Some drivers block inside acquire or present until the next scanout.
// Counting that wait as work can make Auto switch a fast monitor to half
// refresh. If GPU timestamps are missing, retain the frame fence as the
// only signal that shader work may be backing up.
export function submissionMs(elapsed: number, frame: SubmissionTimes) {
  const waits = frame.acquire + frame.present + (frame.total > 0 ? frame.fence : 0)
  return Math.max(0, elapsed - waits)
}

// Mailbox can accept several frames per scan even when the panel displays
// only one. Schedule on a monotonic grid, keeping the fractional period and
// dropping missed deadlines instead of replaying old frames.
export class DisplayPacer {
  private mode?: Pacing
  private frameCap = 0
  private next = 0
  private samples: number[] = []
  private votes = 0
  hz = 0
  divisor = 1
  get budget() {
    return Math.max(this.hz ? (1000 * this.divisor) / this.hz : 0, this.frameCap ? 1000 / this.frameCap : 0)
  }
  // A late wake-up should not speed up this turn and slow down the next
  // one. Use the planned time for small timer errors. After a real stall
  // honor elapsed time and start a fresh grid to avoid catch-up bursts.
  sample(now: number) {
    const tolerance = Math.min(2.8, this.budget * 0.18)
    return Math.abs(now - this.next) <= tolerance ? this.next : now
  }
  reset() {
    this.mode = undefined
    this.frameCap = 0
    this.hz = 0
    this.next = this.votes = 0
    this.samples.length = 0
    this.divisor = 1
  }
  private adapt(work: number) {
    if (this.mode !== 'auto' || this.hz < 90 || work <= 0 || work > 100) return
    this.samples.push(work)
    if (this.samples.length < Math.max(36, (this.hz * 0.4) / this.divisor)) return
    this.samples.sort((a, b) => a - b)
    const typical = this.samples[Math.floor(0.8 * this.samples.length)]
    this.samples.length = 0
    const periods = typical * 0.001 * this.hz
    const capped = this.frameCap ? this.hz / this.frameCap : 0
    const limit = Math.min(4, Math.floor(this.hz / 45))
    // Require repeated overruns to step down and ample headroom to step up.
    if (periods > Math.max(capped, this.divisor) * 1.04 && this.divisor < limit)
      this.votes = Math.max(0, this.votes) + 1
    else if (this.divisor > 1 && periods < Math.max(capped, this.divisor - 1) * 0.82)
      this.votes = Math.min(0, this.votes) - 1
    else this.votes = 0
    if (this.votes >= 2 || this.votes <= -3) {
      this.divisor += Math.sign(this.votes)
      this.votes = 0
    }
  }
  deadline(start: number, work: number, hz: number, mode: Pacing, frameCap = 0) {
    if (!Number.isFinite(hz) || hz < 24 || hz > 1000) hz = 0
    if (!hz && !frameCap) {
      this.reset()
      return start
    }
    if (
      this.mode !== mode ||
      this.hz !== hz ||
      this.frameCap !== frameCap ||
      Math.abs(start - this.next) > 200
    ) {
      this.reset()
      this.hz = hz
      this.frameCap = frameCap
      this.mode = mode
      this.divisor = mode === 'half' ? 2 : 1
      this.next = start
    }
    const sampled = this.sample(start)
    this.adapt(work)
    this.next = sampled + this.budget
    return this.next
  }
}
