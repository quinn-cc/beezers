// Replay recorded uncapped frame costs against fixed callback clocks.
// A sensitivity test, not a measurement of a particular panel or compositor.
// A depth of one models a blocking draw. Two allows one queued frame.
import { readFileSync } from 'node:fs'
import { FramePacer, type Pacing } from '../src/client/frame-rate.js'
import assert from 'node:assert/strict'
function trial(costs: number[], hz: number, mode: Pacing, depth: number) {
  const period = 1000 / hz
  const pace = new FramePacer()
  const gap: number[] = []
  const work: number[] = []
  const pipeline: number[] = []
  let i = 0,
    previous = 0,
    busy = 0
  const counts: Record<number, number> = {}
  const clock = (tick: number) => Math.round(tick * period * 10) / 10
  // The garage receives all callbacks even when it draws at a lower rate.
  for (let tick = -Math.round(hz * 1.5); tick < 0; tick++) pace.due(clock(tick), false, mode)
  pace.reset()
  for (let tick = 0; tick < Math.ceil(hz * 29); tick++) {
    const now = clock(tick)
    while (pipeline.length && pipeline[0] <= now) pipeline.shift()
    if (pipeline.length >= depth) continue
    if (!pace.due(now, true, mode)) continue
    busy = Math.max(now, busy) + costs[i++ % costs.length]
    pipeline.push(busy)
    if (now > 5800) {
      if (previous) {
        gap.push(now - previous)
        work.push(busy - now)
        counts[pace.divisor] = (counts[pace.divisor] ?? 0) + 1
      }
      previous = now
    }
  }
  assert.ok(gap.length > 0)
  const avg = gap.reduce((a, b) => a + b) / gap.length
  const spread = Math.sqrt(gap.reduce((a, b) => a + (b - avg) ** 2, 0) / gap.length)
  const p95 = (list: number[]) => +list.sort((a, b) => a - b)[Math.floor(0.95 * list.length)].toFixed(2)
  return {
    fps: +(1000 / avg).toFixed(1),
    variation: +spread.toFixed(2),
    p95: p95(gap),
    queue95: p95(work),
    counts,
  }
}
const paths = process.argv.slice(2)
if (!paths.length)
  throw new Error('Pass *-uncapped-intervals.json from TIMELINE=1 GPU=1 UNCAPPED=1 npm run test:load')
for (const path of paths) {
  const costs: number[] = JSON.parse(readFileSync(path, 'utf8'))
  assert.ok(costs.length > 60 && costs.every((c) => Number.isFinite(c) && c >= 0))
  for (const depth of [1, 2])
    for (const hz of [60, 120, 144, 165, 239.94, 360]) {
      const native = trial(costs, hz, 'native', depth)
      const auto = trial(costs, hz, 'auto', depth)
      const half = trial(costs, hz, 'half', depth)
      console.log(JSON.stringify({ path, depth, hz, native, auto, half }))
    }
}
