import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FrameRate } from '../src/client/frame-rate.js'
import { toggleAudio, silenced } from '../src/client/profile.js'

test('frame rate counts submitted frames, resets stale readings and is independent of server ticks', () => {
  const rate = new FrameRate()
  for (const hz of [4, 24, 60, 144, 240]) {
    rate.reset()
    assert.equal(rate.fps, 0)
    for (let i = 0; i <= hz; i++) rate.drawn((i * 1000) / hz)
    assert.equal(rate.fps, hz)
  }
  rate.drawn(4000)
  assert.equal(rate.fps, 0)
  for (let i = 1; i <= 60; i++) if (i % 2 === 0) rate.drawn(4000 + (i * 1000) / 60)
  assert.equal(rate.fps, 30)
})
test('unmuting a muted or empty slider restores audible gain and retains a preferred volume', () => {
  for (const muted of [false, true]) {
    const off = { muted, volume: 0 }
    assert.ok(silenced(off))
    const on = toggleAudio(off)
    assert.ok(!silenced(on))
    assert.equal(on.volume, 0.62)
  }
  const p = { muted: false, volume: 0.3 }
  assert.deepEqual(toggleAudio(toggleAudio(p)), p)
})
import { FramePacer } from '../src/client/frame-rate.js'
import { randomSeed } from '../src/shared/geometry.js'

test('a high FPS average still reports a long frame', () => {
  const counter = new FrameRate()
  counter.drawn(0)
  for (let t = 4; t < 440; t += 4) counter.drawn(t)
  counter.drawn(500)
  assert.equal(counter.fps, 220)
  assert.equal(counter.p95, 4)
  assert.equal(counter.peak, 64)
})
test('pacing follows fractional and integer display clocks including when choosing half rate', () => {
  for (const hz of [59.94, 60, 75, 90, 120, 144, 165, 239.94, 360]) {
    const pace = new FramePacer()
    for (let tick = 0; tick < 600; tick++)
      assert.ok(pace.due(Math.round((tick * 10000) / hz) / 10, true, 'auto'))
    assert.equal(pace.hz, Math.round(hz))
    let count = 0
    for (let tick = 600; tick < 1000; tick++)
      if (pace.due(Math.round((tick * 10000) / hz) / 10, true, 'half')) count++
    assert.equal(count, 200)
    assert.equal(pace.divisor, 2)
  }
})
test('only sustained misses on regular high-refresh browsers enable automatic pacing', () => {
  for (const hz of [60, 120, 144, 240]) {
    const pace = new FramePacer()
    let now = 1
    for (let i = 1; i < 1200; i++) {
      // The simulated overload clears when the browser has twice as long to draw.
      now += ((i < 26 || i % 6 || pace.divisor === 2 ? 1 : 2) * 1000) / hz
      pace.due(now, true, 'auto')
    }
    assert.equal(pace.hz, hz)
    assert.equal(pace.divisor, hz >= 118 ? 2 : 1)
    assert.equal(pace.due(now + 1000 / hz, true, 'native'), true)
    pace.reset(true)
    assert.equal(pace.hz, 0)
    assert.equal(pace.divisor, 1)
  }
  const rng = randomSeed(121),
    variable = new FramePacer()
  let now = 0
  for (let i = 0; i < 1800; i++) {
    now += 2 + rng() * 7
    assert.equal(variable.due(now, true, 'auto'), true)
  }
  assert.equal(variable.hz, 0)
})
import { FrameHistory } from '../src/client/frame-rate.js'
import { SceneTimer } from '../src/client/render/gpu/timing.js'
test('the frame cap preserves fractional monitor cadence, half rate and accurate missed-draw counts', () => {
  for (const hz of [59.94, 60, 75, 90, 120, 144, 165, 239.94, 360]) {
    for (const cap of [30, 60, 90, 144, 0]) {
      for (const mode of ['auto', 'native', 'half'] as const) {
        const pace = new FramePacer()
        const history = new FrameHistory()
        let frames = 0
        for (let i = 0; i < hz * 12; i++) {
          const now = Math.round((i * 10000) / hz) / 10
          if (pace.due(now, true, mode, cap) && now >= 2000) {
            frames++
            history.drawn(now, pace.budget, 1, undefined, pace.drawSlots)
          }
        }
        const expected = Math.min(cap || Infinity, hz / (mode === 'half' ? 2 : 1))
        const message = JSON.stringify({ hz, cap, mode, frames, expected })
        assert.ok(Math.abs(frames - 10 * expected) <= 1.1, message)
        assert.ok(Math.abs(pace.budget - 1000 / expected) < 0.05, message)
        assert.equal(history.summary().misses, 0, message)
        assert.equal(pace.divisor, mode === 'half' ? 2 : 1, message)
      }
    }
  }
})
test('switching the cap and returning from stalls never replays missed draws', () => {
  const pace = new FramePacer()
  const tick = (time: number, cap = 60) => pace.due(time, true, 'native', cap)
  assert.equal(tick(0), true)
  assert.equal(tick(8), false)
  assert.equal(tick(100), true)
  assert.equal(tick(108), false)
  assert.equal(tick(110, 0), true)
  assert.equal(tick(113, 30), true)
  assert.equal(tick(132, 30), false)
  assert.equal(tick(3000, 30), true)
  assert.equal(tick(3019, 30), false)
})
test('diagnostic history preserves a single late frame, counts against the actual draw interval and expires it', () => {
  const history = new FrameHistory()
  const period = 1000 / 240
  for (let i = 0; i < 960; i++) {
    if (i === 120 || i === 121) continue
    if (i === 122) history.corrected(0.0175, -Math.PI / 8)
    history.drawn(period * i, period, 1, i === 937 ? 2 : undefined)
  }
  const stats = history.summary()
  assert.equal(stats.frames, 957)
  assert.equal(stats.misses, 1)
  assert.ok(Math.abs(stats.peak - 12.5) < 1e-8)
  assert.equal(stats.correction, 0.0175)
  assert.equal(stats.turn, 22.5)
  assert.equal(stats.gpu, 2)
  for (let i = 960; i < 1800; i += 2) history.drawn(period * i, period * 2, 1)
  assert.equal(history.columns.length, 50)
  assert.equal(history.summary().misses, 0)
  assert.equal(history.summary().correction, 0)
  assert.equal(history.summary().gpu, 0)
  history.drawn(14000, 0, 1)
  history.drawn(14400, 0, 1)
  assert.equal(history.summary().frames, 0)
  assert.equal(history.summary().peak, 400)
  assert.equal(history.columns.length, 2)
})
test('GPU observation skips unavailable timestamps, discards disjoint samples, and cleans up', () => {
  let queries = 0,
    active = 0,
    available = false,
    disjoint = false,
    reads = 0,
    disposals = 0,
    hasTimer = true
  const gl = {
    getExtension: () => (hasTimer ? { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 } : null),
    QUERY_RESULT_AVAILABLE: 3,
    QUERY_RESULT: 4,
    createQuery: () => ({ n: ++queries }),
    beginQuery() {
      assert.equal(++active, 1)
    },
    endQuery() {
      assert.equal(--active, 0)
    },
    getQueryParameter(_q: object, id: number) {
      if (id === 3) return available
      assert.ok(available && !disjoint)
      reads++
      return 2150000
    },
    getParameter: () => disjoint,
    deleteQuery() {
      disposals++
    },
  } as unknown as WebGL2RenderingContext
  const timer = new SceneTimer(gl)
  function sample(t: number) {
    const result = timer.begin(t)
    timer.end()
    return result
  }
  assert.equal(sample(0), undefined)
  available = true
  assert.equal(sample(45), undefined)
  available = false
  assert.equal(sample(200), undefined)
  assert.equal(queries, 1)
  available = disjoint = true
  assert.equal(sample(400), undefined)
  disjoint = false
  assert.equal(sample(520), 2.15)
  assert.equal(reads, 1)
  timer.reset()
  assert.equal(queries, disposals)
  hasTimer = false
  assert.equal(sample(900), undefined)
  timer.reset(true)
  hasTimer = true
  assert.equal(sample(950), undefined)
  timer.reset()
  assert.equal(disposals, 4)
})
test('the calibrated browser clock survives repeated skipped callbacks and re-learns a new monitor', () => {
  const pace = new FramePacer()
  const tick = 1000 / 239.94
  let slot = 0
  const step = (n: number, active = true) => {
    slot += n
    return pace.due(Math.round(slot * tick * 10) / 10, active, 'auto')
  }
  for (let i = 0; i < 350; i++) step(1, false)
  pace.reset()
  // Frames that take either 2 or 3 slots must not destabilize the 240 Hz
  // estimate. At 80 FPS a 3-slot draw is on time and stays on time.
  let drawn = true
  for (let i = 0; i < 1100; i++) drawn = step(drawn ? (i % 3 ? 2 : 3) : 1)
  assert.equal(pace.hz, 240)
  assert.equal(pace.divisor, 3)
  assert.ok(Math.abs(pace.budget - 12.5) < 0.03)
  for (let i = 0; i < 900; i++) step(4)
  assert.equal(pace.hz, 60)
  assert.equal(pace.divisor, 1)
  for (let i = 0; i < 420; i++) step(1)
  assert.equal(pace.hz, 240)
  assert.equal(pace.divisor, 1)
})
test('one missed refresh is visible even in a paced 80 fps stream', () => {
  const data = new FrameHistory()
  for (const t of [0, 12.5, 25, 41.66, 54.16]) data.drawn(t, 12.5, 1, undefined, 3)
  assert.equal(data.summary().misses, 1)
  assert.equal(data.summary().frames, 4)
})
