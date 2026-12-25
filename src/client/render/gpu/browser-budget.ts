import type { Prefs } from '../../profile.js'
import { effectPlan, type Adapter } from './profile.js'

const steps = [1, 0.72, 0.49, 0.32]
const minimumArea = 640 * 360

// Sample frames that actually drew. A WebGL fence can defer several draws
// while the animation loop continues to run and gather player input.
export class BrowserBudget {
  private level = 0
  private last?: number
  private elapsed = 0
  private frames = 0
  private late = 0
  private good = 0
  private warm = 1000

  reset() {
    this.level = 0
    this.pause()
  }
  pause() {
    this.last = undefined
    this.elapsed = this.frames = this.late = this.good = 0
    this.warm = 1000
  }

  resize(gpu: Adapter, prefs: Prefs, pixels: number) {
    gpu.sceneScale = 1
    if (pixels <= minimumArea || !effectPlan(gpu, prefs).low) return
    // Only cap an unidentified GPU after observing sustained overload.
    const cap = gpu.software ? 360000 : gpu.limited ? 1_200_000 : this.level ? 2_400_000 : Infinity
    const area = Math.max(minimumArea, Math.min(cap, pixels) * steps[this.level])
    gpu.sceneScale = Math.sqrt(area / pixels)
  }

  // Return true only when Auto just switched to the simpler rendering path.
  drawn(now: number, gpu: Adapter, prefs: Prefs, pixels: number) {
    if (prefs.quality !== 'low' && prefs.quality !== 'auto') return false
    const gap = now - (this.last ?? now)
    this.last = now
    if (!(gap > 0 && gap <= 1000)) return false
    if (this.warm > 0) {
      this.warm -= Math.min(100, gap)
      return false
    }
    const intentional = prefs.frameCap === 30 || prefs.pacing === 'half'
    this.elapsed += Math.min(250, gap)
    this.late += Number(gap > (intentional ? 49 : 36))
    this.frames++
    if (this.elapsed < 1100 || this.frames < 8) return false
    const average = this.elapsed / this.frames
    const struggling = this.late / this.frames > 0.44 && average > (intentional ? 48 : 37)
    this.good = average < (intentional ? 34 : 18) && !this.late ? this.good + 1 : 0
    this.elapsed = this.late = this.frames = 0
    const low = effectPlan(gpu, prefs).low
    if (struggling) {
      if (!low && gpu.tracing && prefs.tracing === 'on') return false
      if (!low) gpu.pressure = 4
      if (low && this.level === steps.length - 1) return false
      this.level = Math.min(steps.length - 1, this.level + (average > 70 ? 2 : 1))
    } else if (this.good >= 9 && this.level > 0) {
      // Recover one step after ten stable seconds, keeping the Low effect
      // set for this match to avoid repeatedly rebuilding the whole arena.
      this.level--
      this.good = 0
    } else return false
    this.warm = 700
    this.resize(gpu, prefs, pixels)
    return !low
  }
}
