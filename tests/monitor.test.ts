import test from 'node:test'
import assert from 'node:assert/strict'
import { DisplayPacer } from '../native/src/cadence.js'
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
