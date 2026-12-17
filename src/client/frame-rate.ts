export type Pacing = 'auto' | 'native' | 'half'

/** Measures actual scene submissions, including time spent waiting for a
 * browser animation frame. Physics ticks and skipped draws don't count. */
export class FrameRate {
  fps = 0
  p95 = 0
  peak = 0
  private start: number | null = null
  private previous = 0
  private gaps: number[] = []
  reset() {
    this.start = null
    this.fps = this.p95 = this.peak = 0
    this.gaps.length = 0
  }
  drawn(now: number) {
    const dt = now - this.previous
    if (dt < 0 || dt > 2000) this.reset()
    this.previous = now
    if (this.start === null) {
      this.start = now
      return
    }
    if (dt <= 0) return
    this.gaps.push(dt)
    const elapsed = now - this.start
    if (elapsed >= 500) {
      this.fps = Math.round((this.gaps.length * 1000) / elapsed)
      this.gaps.sort((a, b) => a - b)
      this.p95 = this.gaps[Math.ceil(this.gaps.length * 0.95) - 1]
      this.peak = this.gaps[this.gaps.length - 1]
      this.start = now
      this.gaps.length = 0
    }
  }
}

// Measure browser animation timestamps even while the garage throttles
// its own draws. Never assume a driver's FPS or a particular monitor mode.
// A stable period has both a repeating minimum interval and integer-multiple
// gaps. Free-running and variable-refresh callbacks can fail that test. In
// that case leave the browser's presentation cadence alone.
function fitInterval(gaps: number[], basis: number, known: boolean) {
  if (basis < 2.04 || basis > 35) return 0
  let fits = 0,
    short = 0,
    sum = 0,
    steps = 0
  for (const dt of gaps) {
    const n = Math.round(dt / basis)
    if (n < 1 || n > 9 || Math.abs(dt - basis * n) > Math.max(0.29, 0.029 * basis) * Math.sqrt(n)) continue
    fits++
    if (n === 1) short++
    sum += dt
    steps += n
  }
  return fits >= 0.83 * gaps.length && (known || short >= 0.26 * gaps.length) ? sum / steps : 0
}
function cadence(gaps: number[], prior: number) {
  // A 240 Hz tab that repeatedly misses a callback can appear to run at
  // 120 or 80 Hz. Prefer the calibrated clock while the gaps still fit it.
  if (prior) {
    const known = fitInterval(gaps, prior, true)
    if (known) return known
  }
  gaps.sort((a, b) => a - b)
  return fitInterval(gaps, gaps[Math.floor(gaps.length * 0.13)], false)
}
export class FramePacer {
  private period = 0
  private capInterval = 0
  private nextDraw?: number
  private previous?: number
  private lastDraw?: number
  private gaps: number[] = []
  private window = 0
  private pressure = 0
  private stable = 0
  private rendered = 0
  private late = 0
  private warm = 0
  private uncertain = 0
  private slower = 0
  private automatic = 1
  divisor = 1
  get budget() {
    return Math.max(this.capInterval, this.period * this.divisor)
  }
  get drawSlots() {
    return this.period ? this.budget / this.period : this.divisor
  }
  get hz() {
    return this.period ? Math.round(1000 / this.period) : 0
  }
  reset(full = false) {
    this.window = this.pressure = this.stable = 0
    this.rendered = this.late = 0
    this.automatic = this.divisor = 1
    this.warm = 1300
    this.lastDraw = undefined
    this.nextDraw = undefined
    this.capInterval = 0
    this.gaps.length = 0
    if (full) {
      this.slower = this.uncertain = this.period = 0
      this.previous = undefined
    }
  }
  private measure(active: boolean, mode: Pacing) {
    const gaps = this.gaps
    // A move to a slower monitor can also look like a perfect divisor.
    // Relearn only after multiple windows at that uniform slower interval.
    const multiplier = this.period ? Math.round(gaps[0] / this.period) : 0
    if (multiplier > 1 && gaps.every((dt) => Math.abs(dt / this.period - multiplier) < 0.15)) this.slower++
    else this.slower = 0
    const period = cadence(gaps, this.slower >= 4 ? 0 : this.period)
    const frames = this.rendered
    const rate = this.late / (frames || 1)
    this.rendered = this.late = 0
    this.window = 0
    if (!period) {
      // Do not oscillate in response to a compilation hitch or a resize.
      if (++this.uncertain >= 3) {
        this.period = this.stable = this.pressure = 0
        this.automatic = 1
      }
      gaps.length = 0
      return
    }
    this.uncertain = 0
    if (!this.period || Math.abs(period - this.period) > 0.1 * this.period) {
      this.period = period
      this.slower = this.pressure = this.stable = 0
      this.automatic = 1
    } else this.period = 0.8 * this.period + 0.2 * period
    if (active && mode === 'auto' && this.warm <= 0 && this.hz >= 118 && frames >= 18) {
      // Count misses of the selected *draw* interval. Missing one callback
      // during a planned two-callback frame is still an on-time frame.
      // Allow 240 -> 120 -> 80 -> 60, never adapt below ~60 Hz.
      const limit = Math.min(6, Math.floor(this.hz / 59))
      if (rate > (this.automatic === 1 ? 0.105 : 0.16) && this.automatic < limit) {
        this.pressure += rate > 0.38 ? 2 : 1
        if (this.pressure >= 4) {
          this.automatic++
          this.pressure = this.stable = 0
        }
      } else this.pressure = Math.max(0, this.pressure - 2)
      if (this.automatic > 1) {
        this.stable = rate < 0.009 ? this.stable + 1 : 0
        if (this.stable >= 64) {
          this.automatic--
          this.stable = 0
        }
      }
    }
    gaps.length = 0
  }
  // Returns whether to draw. Capture input, send packets, and advance the
  // local predictor on every callback, even those without a new render.
  due(now: number, active: boolean, mode: Pacing, frameCap = 0) {
    const dt = this.previous === undefined ? 0 : now - this.previous
    if (dt < 0 || dt > 600) this.reset(true)
    this.previous = now
    if (dt > 0 && dt < 600) {
      this.gaps.push(dt)
      this.window += dt
      if (active) this.warm -= dt
      if (this.gaps.length >= 26 && (this.window >= 680 || (!this.period && this.gaps.length >= 52)))
        this.measure(active, mode)
    }
    this.divisor = !active ? 1 : mode === 'half' ? 2 : mode === 'native' || !this.period ? 1 : this.automatic
    const interval = frameCap > 0 ? 1000 / frameCap : 0
    if (interval !== this.capInterval) {
      this.nextDraw = undefined
      this.capInterval = interval
    }
    const elapsed = this.lastDraw === undefined ? Infinity : now - this.lastDraw
    // Leave a half-period tolerance for fractional refresh and rounding.
    if (
      this.divisor > 1 &&
      (this.period
        ? elapsed < this.period * (this.divisor - 0.5)
        : elapsed !== Infinity && elapsed < dt * 1.45)
    )
      return false
    // Keep the fractional remainder. At 144 Hz a 60 FPS limit must alternate
    // two and three callbacks per frame. Never replay draws missed in a stall.
    if (interval > this.period * this.divisor + 0.1) {
      const target = this.nextDraw ?? now
      const remaining = now + 0.25 - target
      if (remaining < 0) return false
      this.nextDraw = target + (Math.floor(remaining / interval) + 1) * interval
    } else this.nextDraw = undefined
    if (active && this.period && elapsed !== Infinity && elapsed > 0) {
      this.rendered++
      if (elapsed > (Math.ceil(this.drawSlots - 0.03) + 0.48) * this.period) this.late++
    }
    this.lastDraw = now
    return true
  }
}
// Each column spans 100 ms of browser time, not a fixed number of frames.
// The peak makes one late frame visible at 240 Hz. Empty slots preserve long
// gaps. There is no assumed refresh budget on free-running or variable clocks.
function column(stamp: number) {
  return { stamp, peak: 0, misses: 0, frames: 0, submit: 0, ratio: 0, correction: 0, turn: 0 }
}
export class FrameHistory {
  readonly columns: ReturnType<typeof column>[] = []
  private previous?: number
  private position = 0
  private turn = 0
  private gpu: { time: number; ms: number }[] = []
  reset() {
    this.previous = undefined
    this.gpu.length = this.columns.length = 0
    this.position = this.turn = 0
  }
  corrected = (distance: number, radians: number) => {
    this.position = Math.max(this.position, distance)
    this.turn = Math.max(this.turn, Math.abs((radians * 180) / Math.PI))
  }
  drawn(now: number, budget: number, submit: number, gpu?: number, divisor = 1) {
    const dt = this.previous === undefined ? 0 : now - this.previous
    if (dt < 0 || dt > 2000) this.reset()
    const stamp = Math.floor(now / 100)
    const cols = this.columns
    while (cols.length && cols[0].stamp <= stamp - 50) cols.shift()
    let last = cols[cols.length - 1]
    if (!last || last.stamp !== stamp) {
      last = column(stamp)
      cols.push(last)
    }
    if (this.previous !== undefined && dt > 0) {
      last.peak = Math.max(last.peak, dt)
      if (budget > 0) {
        // With a divisor of three, four vsyncs are one late, even
        // though the interval is less than 1.5 times the draw budget.
        // A fractional FPS limit can consume either neighboring slot count.
        const extra = (dt / budget) * divisor - Math.ceil(divisor - 0.03)
        last.ratio = Math.max(last.ratio, 1 + extra)
        if (extra > 0.48) last.misses++
        last.frames++
      }
    }
    last.submit = Math.max(last.submit, submit)
    last.correction = Math.max(last.correction, this.position)
    last.turn = Math.max(last.turn, this.turn)
    this.position = this.turn = 0
    this.previous = now
    if (gpu !== undefined) this.gpu.push({ time: now, ms: gpu })
    while (this.gpu.length && now - this.gpu[0].time > 1100) this.gpu.shift()
  }
  summary() {
    const out = { peak: 0, misses: 0, frames: 0, submit: 0, correction: 0, turn: 0, gpu: 0 }
    for (const c of this.columns) {
      out.peak = Math.max(out.peak, c.peak)
      out.misses += c.misses
      out.frames += c.frames
      out.submit = Math.max(out.submit, c.submit)
      out.correction = Math.max(out.correction, c.correction)
      out.turn = Math.max(out.turn, c.turn)
    }
    const gpu = this.gpu.map((g) => g.ms).sort((a, b) => a - b)
    if (gpu.length) out.gpu = gpu[Math.floor(gpu.length / 2)]
    return out
  }
}
