import test from 'node:test'
import assert from 'node:assert/strict'
import { DisplayPacer, submissionMs } from '../native/src/cadence.js'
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
