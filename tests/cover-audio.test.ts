import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CoverAudio, arrangement, type Direction, type Layer } from '../src/client/cover-audio.js'
import { listeningSpace, obstructed, spaceAt } from '../src/client/acoustics.js'
import { insideCover } from '../src/shared/motion.js'
import { pos } from '../src/shared/types.js'
import { backstop, catalog, equip, game, place, step } from './fixture.js'

const mix = catalog.flags.overthruster.audio!.cover!
const voice = arrangement(mix)
function trace() {
  const events: [Layer, Direction?][] = []
  const bus = new CoverAudio((name, part) => events.push([name, part]))
  return { bus, take: () => events.splice(0) }
}

test('crossing the outer wall plays one cut and one sustained loop even over adjacent solids', () => {
  const { bus, take } = trace()
  bus.update(mix, 0)
  bus.update(undefined, 5)
  assert.deepEqual(take(), [])
  bus.update(mix, 5)
  assert.deepEqual(take(), [
    ['cut', voice.enter],
    ['warp', undefined],
    ['hum', voice.hum],
  ])
  for (const i of [5, 1, 3, 3, 8]) bus.update(mix, i)
  assert.deepEqual(take(), [])
  bus.update(mix, 0)
  bus.update(mix, 0)
  assert.deepEqual(take(), [
    ['hum', undefined],
    ['cut', voice.exit],
    ['warp', voice.warp],
  ])
})

test('OO plays one entry, loop and release through an Apocalypse building, including hull contact', () => {
  const { g, a } = game({ map: 'apocalypse' })
  const { bus, take } = trace()
  place(a, -134, 190)
  equip(g, a, 'overthruster')
  const room = spaceAt(pos(-134, 174, 1), g)
  assert.ok(room > 0)
  assert.equal(obstructed(room, spaceAt(pos(-134, 170, 1), g)), false)
  const other = spaceAt(pos(-134, 225, 1), g)
  assert.ok(other > 0 && obstructed(room, other))
  let noseInside = false
  for (let tick = 0; tick < 80; tick++) {
    const space = listeningSpace(a, g)
    assert.equal(space, insideCover(a, g) ? room : 0)
    if (space && !spaceAt(a, g)) noseInside = true
    bus.update(mix, space)
    step(g, 1, a, { drive: 1 })
  }
  assert.ok(noseInside)
  assert.ok(a.z < 160)
  assert.deepEqual(take(), [
    ['cut', voice.enter],
    ['warp', undefined],
    ['hum', voice.hum],
    ['hum', undefined],
    ['cut', voice.exit],
    ['warp', voice.warp],
  ])
})

test('OO descent through an Apocalypse deck sounds only while passing through the solid', () => {
  const { g, a } = game({ map: 'apocalypse' })
  place(a, 103.5, 0, 0, 30)
  equip(g, a, 'overthruster')
  assert.equal(listeningSpace(a, g), 0)
  step(g, 1, a, { use: true })
  const deck = listeningSpace(a, g)
  assert.ok(deck > 0)
  assert.equal(spaceAt(pos(a.x, a.z, 29), g), deck)
  step(g, 60)
  assert.ok(a.y < 25)
  assert.equal(listeningSpace(a, g), 0)
})

test('OO keeps blocks and meshes separate and ignores the map boundary', () => {
  const { g, a } = game({}, { ...backstop, surface: 'apocalypse', size: [800, 800] })
  place(a, -134, 174)
  assert.equal(listeningSpace(a, g), 0)
  equip(g, a, 'overthruster')
  const mesh = listeningSpace(a, g)
  assert.ok(mesh > g.map.blocks.length)
  assert.equal(spaceAt(a, g), mesh)
  place(a, 0, -45)
  assert.equal(listeningSpace(a, g), 1)
  assert.ok(obstructed(mesh, spaceAt(a, g)))
  place(a, 399, 0)
  assert.equal(listeningSpace(a, g), 0)
})

test('cutting off the listener inside cover releases every voice without an exit warp', () => {
  const { bus, take } = trace()
  for (const space of [0, 4]) {
    bus.update(mix, 4)
    take()
    bus.update(undefined, space)
    bus.update(mix, 0)
    assert.deepEqual(take(), [
      ['hum', undefined],
      ['cut', undefined],
      ['warp', undefined],
    ])
  }
  bus.update(mix, 2)
  take()
  bus.reset()
  bus.update(mix, 0)
  assert.deepEqual(take(), [
    ['hum', undefined],
    ['cut', undefined],
    ['warp', undefined],
  ])
})

test('an optional sound mix controls the samples while sharing pitch, envelopes and loop points', () => {
  assert.ok(voice.enter.rate > voice.enter.finish)
  assert.ok(voice.exit.rate < voice.exit.finish)
  assert.ok(voice.warp.rate < voice.warp.finish)
  assert.ok(voice.warp.seconds > voice.exit.seconds)
  assert.equal(voice.hum.rate, voice.hum.finish)
  assert.equal(Math.round(voice.hum.start * 22050), 23137)
  assert.equal(Math.round(voice.hum.end * 22050), 43294)
  assert.ok(voice.hum.cutoff < 200)
  assert.ok(voice.hum.fade > 0)
  const alt = arrangement({ loop: 'flap', cut: 'jump', exit: 'land' })
  assert.deepEqual([alt.enter.cue, alt.hum.cue, alt.exit.cue, alt.warp.cue], ['jump', 'flap', 'jump', 'land'])
})
test('phase hum follows the actual plane change once and never triggers cover cutters', () => {
  const { bus, take } = trace()
  const zone = catalog.flags['phantom-zone'].audio!.zoneHum!
  bus.update(undefined, 0)
  assert.deepEqual(take(), [])
  for (const space of [0, 0, 4, 3, 0]) bus.update(undefined, space, zone)
  const cues = take()
  assert.equal(cues.length, 1)
  const [[name, part]] = cues
  assert.equal(name, 'hum')
  assert.equal(part?.cue, 'phantom')
  assert.ok(part && part.end > part.start && part.gain < voice.hum.gain && part.rate > voice.hum.rate)
  bus.update(undefined, 0)
  assert.deepEqual(take(), [
    ['hum', undefined],
    ['cut', undefined],
    ['warp', undefined],
  ])
  bus.update(undefined, 0)
  assert.deepEqual(take(), [])
})
test('the lower crossing sweeps keep their direction and the cover loop is audible', () => {
  assert.ok(voice.enter.rate < 1.6 && voice.enter.finish < 0.64)
  assert.ok(voice.exit.rate < 0.75 && voice.exit.finish < 1.7)
  assert.ok(voice.warp.rate < 1 && voice.warp.finish < 2.1)
  assert.ok(voice.hum.gain >= 0.3 && voice.hum.gain < 0.4)
})
