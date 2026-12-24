import test from 'node:test'
import assert from 'node:assert/strict'
import { DisplayPacer, submissionMs } from '../native/src/cadence.js'
test('Vulkan caps unreported and fast displays while respecting a slower or half-speed display', () => {
  const p = new DisplayPacer()
  for (const hz of [0, 30, 59.94, 60, 120, 144, 165, 239.94]) {
    for (const mode of ['native', 'half', 'auto'] as const) {
      let time = 0
      const fps = Math.min(60, hz ? hz / (mode === 'half' ? 2 : 1) : Infinity)
      for (let i = 0; i < 600; i++) time = p.deadline(time, 13, hz, mode, 60)
      assert.ok(Math.abs(time - 600000 / fps) < 1e-6, JSON.stringify({ hz, mode, time, fps }))
      assert.equal(p.divisor, mode === 'half' ? 2 : 1)
    }
  }
  assert.ok(Math.abs(p.deadline(0, 0, 120, 'native', 30) - 1000 / 30) < 1e-6)
  assert.ok(Math.abs(p.deadline(10, 0, 120, 'native', 0) - 10 - 1000 / 120) < 1e-6)
})
test('Vulkan cadence holds fractional periods without compounding timer jitter across a minute', () => {
  const pacer = new DisplayPacer()
  for (const hz of [59.94, 60, 120, 144, 165, 239.94, 240]) {
    pacer.reset()
    const period = 1000 / hz
    let deadline = 50
    for (let i = 0; i < 60 * hz; i++) {
      const time = deadline + (i ? Math.sin(i * 0.341) * 0.36 : 0)
      deadline = pacer.deadline(time, 1.9, hz, 'native')
      assert.ok(Math.abs(deadline - (50 + (i + 1) * period)) < 0.00001)
    }
  }
})
test('camera and radar sample the same phase under timer jitter without hiding a stall', () => {
  for (const fps of [30, 60, 120, 144, 240]) {
    const p = new DisplayPacer()
    const period = 1000 / fps
    assert.equal(p.sample(95), 95)
    let sampled = 100
    let due = p.deadline(sampled, 2, 240, 'auto', fps)
    for (let i = 0; i < fps * 5; i++) {
      const now = due + 0.5 * Math.sin(i)
      const next = p.sample(now)
      assert.ok(Math.abs(next - sampled - period) < 1e-7)
      sampled = next
      due = p.deadline(now, 2, 240, 'auto', fps)
    }
    // Coming back from a slow frame, never squash the next turn into
    // the tiny remainder before an obsolete deadline.
    for (const multiple of [0.86, 1.98, 3.07]) {
      const late = due + multiple * period
      assert.equal(p.sample(late), late)
      due = p.deadline(late, 3, 240, 'auto', fps)
      assert.ok(Math.abs(due - late - period) < 1e-7)
    }
    p.reset()
    assert.equal(p.sample(due + 0.12), due + 0.12)
  }
})
test('moving between monitors, selecting half speed and restoring a window reset the draw schedule', () => {
  const pacer = new DisplayPacer()
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.0001)
  near(pacer.deadline(520, 1, 240, 'auto'), 520 + 1000 / 240)
  near(pacer.deadline(524, 1, 60, 'auto'), 524 + 1000 / 60)
  near(pacer.deadline(542, 1, 60, 'half'), 542 + 1000 / 30)
  near(pacer.deadline(3602, 1, 60, 'half'), 3602 + 1000 / 30)
  near(pacer.deadline(3711, 1, 0, 'auto'), 3711)
  assert.equal(pacer.divisor, 1)
})
test('auto pacing steps down only under sustained load, then restores refresh when work decreases', () => {
  const p = new DisplayPacer()
  let now = 0
  const run = (work: number, n: number) => {
    for (let i = 0; i < n; i++) now = Math.max(now + work, p.deadline(now, work, 240, 'auto'))
  }
  run(2, 100)
  run(45, 3)
  run(2, 100)
  assert.equal(p.divisor, 1)
  run(6, 420)
  assert.equal(p.divisor, 2)
  run(2, 650)
  assert.equal(p.divisor, 1)
  for (let i = 0; i < 400; i++) now = Math.max(now + 18, p.deadline(now, 18, 60, 'auto'))
  assert.equal(p.divisor, 1)
})
test('a blocking presentation wait cannot trick a fast display into sustained half refresh', () => {
  for (const hz of [120, 144, 165, 240]) {
    const p = new DisplayPacer()
    const interval = 1000 / hz
    let time = 0
    for (let i = 0; i < 15 * hz; i++) {
      const cost = interval * (1 + 0.14 * Math.sin(i * 0.85))
      const frame = { total: interval * 0.41, fence: 0.1, acquire: (i % 6) * 0.21, present: 0 }
      frame.present = cost - frame.acquire - frame.fence - 1.8
      const work = Math.max(frame.total, submissionMs(cost, frame))
      assert.ok(work <= interval * 0.5)
      p.deadline(time, work, hz, 'auto')
      assert.equal(p.divisor, 1)
      time += cost
    }
  }
})
test('CPU submission excludes measured GPU waits but preserves real preparation and queue load', () => {
  const stats = { fence: 4, acquire: 3, present: 5, total: 8 }
  assert.equal(submissionMs(18, stats), 6)
  assert.equal(submissionMs(18, { ...stats, total: 0 }), 10)
  assert.equal(submissionMs(28, stats), 16)
  assert.equal(submissionMs(3, stats), 0)
})
