import { samples, cueIds } from '../src/shared/samples.js'
import { matchClips } from '../src/client/clips.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pointerAxes, steeringBox } from '../src/client/input.js'
import { cueNames, cueFor } from '../src/client/cues.js'
import { panelLayout, reloadLayout } from '../src/client/render/instruments.js'
import type { Prefs } from '../src/client/profile.js'

test('the steering box uses a square dead zone and independent proportional axes', () => {
  for (const [w, h] of [
    [1600, 900],
    [1280, 720],
    [406, 852],
  ]) {
    const { x, y, radius: r, dead: d } = steeringBox(w, h, 1)
    assert.equal(x, w / 2)
    assert.equal(y, h / 2)
    assert.ok(d > 0 && d < r && r < w / 2 && r < h / 2)
    assert.deepEqual(pointerAxes(-d, d, r, d), { drive: 0, turn: 0 })
    assert.deepEqual(pointerAxes(-r * 3, -r * 2, r, d), { drive: 1, turn: -1 })
    assert.deepEqual(pointerAxes(r * 3, r * 2, r, d), { drive: -1, turn: 1 })
    const half = (d + r) * 0.5
    const val = pointerAxes(half, -half, r, d)
    assert.ok(Math.abs(val.drive - 0.5) < 1e-12 && Math.abs(val.turn - 0.5) < 1e-12)
    assert.ok(steeringBox(w, h, 2).radius < r)
  }
})
test('shot bars sit beside the right rail and stay centered for one to twelve shells', () => {
  for (const [w, h] of [
    [320, 568],
    [680, 480],
    [1280, 720],
    [1920, 1080],
    [3840, 2160],
  ]) {
    for (const count of [1, 3, 7, 12]) {
      const r = steeringBox(w, h, 1).radius
      const { left, top, width, height, step } = reloadLayout(w, h, r, count)
      assert.ok(left > r && left + width < w / 2)
      if (w >= 680) assert.equal(left, Math.round(r) + width + 16)
      assert.ok(Math.abs(top * 2 + (count - 1) * step + height) <= 1)
      assert.ok(height < step && width >= 8)
    }
  }
})

test('square radar and adjacent console obey panel scaling, visibility and phone bounds', () => {
  const prefs = { panelScale: 1, showRadar: true, touch: 'never' } as Prefs
  const panel = panelLayout(1600, 1000, prefs, false)
  assert.equal(panel.side, 315)
  assert.equal(panel.height, 248)
  assert.equal(panel.x, panel.side + 2 * panel.gap)
  const hidden = panelLayout(1600, 1000, { ...prefs, showRadar: false }, false)
  assert.equal(hidden.x, panel.gap)
  for (const [w, h] of [
    [320, 568],
    [844, 390],
    [390, 844],
  ]) {
    const touch = panelLayout(w, h, { ...prefs, touch: 'always' }, false)
    assert.ok(touch.compact && touch.touch)
    assert.ok(touch.bottom > 0 && touch.bottom + touch.side < h)
    assert.ok(touch.side < w * 0.36)
  }
})
test('one canonical WAV filename per event, no generated defaults', () => {
  assert.equal(cueIds.length, 34)
  assert.deepEqual(Object.keys(cueNames).sort(), cueIds.slice().sort())
  const files = cueIds.map((cue) => ({ name: samples[cue] + '.wav' }))
  const mapped = matchClips([...files, { name: 'extra.wav' }, { name: 'jump.mp3' }])
  assert.equal(mapped.size, 34)
  for (const [i, c] of cueIds.entries()) assert.equal(mapped.get(c), files[i])
  const event = { kind: 'identify', who: 'p1', x: 0, y: 0, z: 0 } as const
  assert.equal(cueFor(event), 'identify')
  assert.equal(cueFor({ ...event, other: 'p2', info: 'lock' }), 'hunt')
})
