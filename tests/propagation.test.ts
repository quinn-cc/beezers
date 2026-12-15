import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blockSchema, type Block } from '../src/shared/content.js'
import { traceSound, soundSpeed, earLag } from '../src/client/propagation.js'
import { worldCue } from '../src/client/cues.js'
import { game } from './fixture.js'

const ear = { x: 0, y: 2, z: 15 },
  source = { x: 0, y: 2, z: 0 }
const wall = (x: number, kind: Block['kind'] = 'barrier') =>
  blockSchema.parse({ at: [x, 0], size: [2, 180], height: 12, kind })
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`)
test('an open field has one direct arrival. Two flat walls produce a stereo pair and two longer paths', () => {
  assert.equal(traceSound(game().g.map, source, ear, 0).length, 1)
  const { g } = game({}, { blocks: [wall(-11), wall(11)] })
  const [dry, left, right, bounce, other] = traceSound(g.map, source, ear, 0)
  near(dry.delay, 15 / soundSpeed)
  near(dry.gain, 1)
  near(dry.pan, 0)
  near(left.delay, 25 / soundSpeed)
  near(left.pan, -0.8)
  near(right.pan, 0.8)
  near(left.delay, right.delay)
  near(left.gain, right.gain)
  near(earLag(right.pan), 0.000504)
  near(bounce.delay, Math.hypot(40, 15) / soundSpeed)
  near(other.pan, -bounce.pan)
  assert.ok(bounce.order === 2 && bounce.gain < right.gain && bounce.cutoff < right.cutoff)
  assert.ok(right.gain < dry.gain)
})
test('a 90 degree turn pans the same reflection to a different ear and rear walls return more slowly', () => {
  const { g } = game({}, { blocks: [wall(11, 'glass')] })
  const glass = traceSound(g.map, source, ear, 0)
  const turned = traceSound(g.map, source, ear, -Math.PI * 0.5)
  near(turned[0].pan, 0.96)
  near(turned[1].pan, 0.6)
  near(turned[1].delay, glass[1].delay)
  const { g: rough } = game({}, { blocks: [wall(11, 'rock')] })
  const dull = traceSound(rough.map, source, ear, 0)[1]
  assert.ok(glass[1].cutoff > dull.cutoff && glass[1].gain > dull.gain)
  const { g: far } = game({}, { blocks: [wall(19, 'glass')] })
  assert.ok(traceSound(far.map, source, ear, 0)[1].delay > glass[1].delay)
})
test('reflections stop at finite edges and occluders, elevated decks reflect only on their accessible faces', () => {
  const small = blockSchema.parse({ at: [11, -24], size: [2, 4], height: 10 })
  const { g } = game({}, { blocks: [small] })
  assert.equal(traceSound(g.map, source, ear, 0).length, 1)
  const slab = blockSchema.parse({ at: [0, 7.5], kind: 'bridge', size: [20, 26], floor: 8, height: 2 })
  const { g: under } = game({}, { blocks: [slab] })
  near(traceSound(under.map, source, ear, 0)[1].metres, Math.hypot(12, 15))
  const fence = blockSchema.parse({ at: [0, 7.5], size: [36, 1], height: 10 })
  const { g: blocked } = game({}, { blocks: [wall(11), fence] })
  const obstructed = traceSound(blocked.map, source, ear, 0)
  assert.equal(obstructed.length, 1)
  assert.ok(obstructed[0].gain < 0.6 && obstructed[0].cutoff < 2200)
})
test('rotated faces and a sloped roof send returns to the correct location', () => {
  const { g } = game({}, { blocks: [{ ...wall(0), at: [0, -11], yaw: 90 }] })
  near(traceSound(g.map, source, ear, 0)[1].metres, 35)
  const slope = blockSchema.parse({ kind: 'ramp', at: [0, 0], size: [24, 20], height: 10 })
  const { g: ramp } = game({}, { blocks: [slope] })
  const point = { x: 0, y: 12, z: 0 }
  near(traceSound(ramp.map, point, point, 0)[1].metres, (2 * 7) / Math.hypot(1, 0.5))
})
test('the cockpit hears its own cue immediately. The reflections option leaves UI and previews dry', () => {
  const { g, a } = game({}, { blocks: [wall(11)] })
  const shot = { kind: 'fire' as const, x: 0, z: 8, y: 1.57, who: a.id }
  const paths = worldCue(shot, a, a, g, true)?.rays
  assert.ok(paths && paths.length > 1)
  assert.equal(paths[0].delay, 0)
  assert.ok(paths[1].delay > 0)
  assert.equal(worldCue(shot, a, a, g, false)?.rays, undefined)
  assert.equal(worldCue({ ...shot, kind: 'identify' }, a, a, g, true)?.rays, undefined)
  assert.equal(worldCue({ ...shot, kind: 'score' }, a, a, g, true)?.rays, undefined)
})
