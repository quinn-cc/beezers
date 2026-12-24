import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blockSchema, type Block } from '../src/shared/content.js'
import { traceSound, soundSpeed, earLag } from '../src/client/propagation.js'
import { worldCue } from '../src/client/cues.js'
import { RecentSounds, voicePriority } from '../src/client/acoustics.js'
import { game, place } from './fixture.js'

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

test('projectile events are heard where they happen, independent of the shooter and audio mode', () => {
  const { g, a, b } = game()
  place(a, 0, 0)
  for (const kind of ['bounce', 'spark', 'wave', 'warp'] as const) {
    const event = { kind, x: 115, y: 1.6, z: 0, who: a.id, shot: 41 }
    const far = worldCue(event, a, a, g)!
    const other = worldCue({ ...event, who: b.id }, a, b, g)!
    const close = worldCue({ ...event, x: -6 }, a, a, g)!
    const dry = worldCue(event, a, a, g, false)!
    assert.ok(far.space === 0 && far.pan > 0.9 && close.pan < -0.9)
    assert.ok(far.rays![0].delay > 0.33 && close.rays![0].delay < 0.02)
    assert.ok(close.volume > 6 * far.volume && far.volume > 0)
    near(far.volume, other.volume)
    near(far.volume, dry.volume)
    near(far.pan, dry.pan)
    assert.equal(dry.rays, undefined)
    assert.equal(worldCue({ ...event, x: 220 }, a, a, g), undefined)
    assert.equal(worldCue({ ...event, x: 0, y: 220 }, a, a, g), undefined)
  }
})

test('distant impacts of our own shots cannot exceed the desktop mixer delay budget', () => {
  const { g, a } = game({}, { size: [1200, 1200] })
  place(a, -300, 0)
  for (const kind of ['bounce', 'spark'] as const) {
    const impact = { kind, x: 300, y: 1.57, z: 0, who: a.id, shot: 7 }
    assert.ok(traceSound(g.map, impact, a, a.yaw)[0].delay > 1.5)
    assert.equal(worldCue(impact, a, a, g), undefined)
    assert.ok(worldCue({ ...impact, x: a.x + 100 }, a, a, g)?.rays?.length)
  }
})

test('height and direction affect both ordinary and traced world playback', () => {
  const { g, a, b } = game()
  place(a, 0, 0)
  const event = { kind: 'fire' as const, x: 10, y: 1.6, z: -10, who: b.id }
  for (const traced of [false, true]) {
    const level = worldCue(event, a, b, g, traced)!
    const up = worldCue({ ...event, y: 120 }, a, b, g, traced)!
    assert.ok(up.volume < level.volume * 0.2 && up.pan < level.pan * 0.2)
    assert.ok(level.pan > 0.7 && level.pan < 0.71)
    if (traced) near(level.pan, level.rays![0].pan)
  }
})

test('a Dimension Door opens at the entrance, even for its owner. A blocked door is silent', () => {
  const { g, a } = game()
  const event = { kind: 'door' as const, who: a.id, x: -18, y: 0, z: a.z, info: 'dimension-door' }
  const opened = worldCue(event, a, a, g)!
  assert.equal(opened.cue, 'door')
  assert.ok(opened.pan < -0.9 && opened.space === 0 && opened.rays![0].delay > 0.05)
  assert.equal(worldCue({ ...event, info: 'blocked' }, a, a, g), undefined)
})

test('acoustics distinguish sound inside the same cover from sound crossing its boundary', () => {
  const { g } = game({}, { blocks: [wall(0)] })
  const inside = traceSound(g.map, source, ear, 0)[0]
  const outside = { ...ear, x: 8 }
  near(inside.gain, 1)
  assert.equal(inside.cutoff, 0)
  for (const path of [traceSound(g.map, source, outside, 0), traceSound(g.map, outside, source, 0)]) {
    near(path[0].gain, 0.52)
    assert.ok(path[0].cutoff > 0)
  }
})

test('nearby spawns and nonlethal hits are audible without doubling a fatal hit or a private ID', () => {
  const { g, a, b } = game()
  const at = { who: b.id, x: b.x, y: b.y, z: b.z }
  assert.equal(worldCue({ ...at, kind: 'spawn' }, a, b, g)?.cue, 'spawn')
  assert.equal(worldCue({ ...at, kind: 'identify' }, a, b, g), undefined)
  assert.equal(worldCue({ ...at, kind: 'hit' }, a, b, g)?.cue, 'hit')
  assert.equal(worldCue({ ...at, kind: 'hit', defeat: 'blast' }, a, b, g), undefined)
  b.hp = 0
  assert.equal(worldCue({ ...at, kind: 'hit' }, a, b, g), undefined)
  assert.equal(worldCue({ ...at, kind: 'blast' }, a, b, g)?.cue, 'blast')
})

test('same-frame shots from different emitters survive, repeats cannot mask a stronger hit', () => {
  const { g, a, b } = game()
  const recent = new RecentSounds()
  const event = { kind: 'bounce' as const, x: 110, y: 1.7, z: 12, who: b.id, shot: 42 }
  const far = worldCue(event, a, b, g)!
  const close = worldCue({ ...event, x: 6 }, a, b, g)!
  assert.equal(recent.accept(far, 0), true)
  assert.equal(recent.accept(far, 2), false)
  assert.equal(recent.accept(worldCue({ ...event, who: 'c' }, a, undefined, g)!, 2), true)
  assert.equal(recent.accept(worldCue({ ...event, shot: 43 }, a, b, g)!, 2), true)
  assert.equal(recent.accept(close, 3), true)
  assert.equal(recent.accept(far, 5), false)
  assert.equal(recent.accept(close, 40), true)
  recent.clear()
  assert.equal(recent.accept(close, 41), true)
  const blocked = [{ ...close.rays![0], gain: 0.25 }]
  near(voicePriority(0, close.volume, blocked), close.volume / 4)
  assert.ok(voicePriority(-1, 0.33) > voicePriority(0, close.volume, close.rays))
})
