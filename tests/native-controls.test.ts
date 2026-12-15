import assert from 'node:assert/strict'
import { test } from 'node:test'
import { catalog } from './fixture.js'
import { defaultPrefs } from '../src/client/profile.js'
import { Controls } from '../native/src/controls.js'
import { neutral as idle } from '../src/shared/types.js'
const neutral = () => ({ ...idle(), held: false, use: false, identify: false })

test('native pointer lock accumulates relative motion and releases when a menu opens', () => {
  const prefs = defaultPrefs(catalog)
  prefs.steering = 'lock'
  const calls: boolean[] = []
  const c = new Controls(prefs, (enable) => {
    calls.push(enable)
    return enable
  })
  const mouse = { x: 16, y: 13, button: 1, age: 0 }
  const read = () => c.sample(Infinity, false, 1280, 720)
  c.event({ type: 'press', ...mouse }, 1280, 720)
  assert.ok(read().fire)
  c.event({ type: 'release', ...mouse }, 1280, 720)
  c.event({ type: 'move', ...mouse, dx: 999, dy: -500 }, 1280, 720)
  assert.deepEqual(read(), { ...neutral(), drive: 1, turn: 1 })
  c.event({ type: 'move', ...mouse, dx: -c.pointer.x, dy: -c.pointer.y }, 1280, 720)
  assert.deepEqual(read(), neutral())
  c.reset()
  assert.deepEqual(calls, [true, false])
  assert.equal(c.locked, false)
  assert.deepEqual(read(), neutral())
})
test('native wheel modifiers match the console, radar and camera shortcuts', () => {
  const c = new Controls(defaultPrefs(catalog))
  const wheel = (delta: number, mod = 0) =>
    c.event(
      { type: 'wheel', delta, mod, age: 0, clientX: 0.3, clientY: 0.5, scrollX: 0, scrollY: -delta },
      1280,
      720,
    )
  assert.equal(wheel(0), undefined)
  assert.equal(wheel(1), 'up')
  assert.equal(wheel(-1), 'down')
  assert.equal(wheel(1, 1), 'closer')
  assert.equal(wheel(-1, 2), 'farther')
  assert.equal(wheel(1, 64), 'zoomIn')
  assert.equal(wheel(-1, 128), 'zoomOut')
})
test('native controller dead zone and action edges match a standard browser pad', () => {
  const c = new Controls(defaultPrefs(catalog))
  const read = () => c.sample(Infinity, false, 1280, 720)
  const pad = (buttons: number, drive = 0.1, turn = -0.1, menu = false) =>
    c.gamepad({ type: 'pad', buttons, drive, turn, age: 0 }, menu)
  pad(1 | 2 | 4 | 8 | 32 | 128, 0.75, -0.8)
  assert.deepEqual(read(), {
    ...neutral(),
    jump: true,
    identify: true,
    use: true,
    drop: true,
    pass: true,
    fire: true,
    held: true,
    drive: 0.75,
    turn: -0.8,
  })
  pad(1 | 2 | 4 | 8 | 32 | 128)
  assert.deepEqual(read(), { ...neutral(), held: true })
  assert.equal(pad(512), 'menu')
  c.reset()
  assert.equal(pad(512, 0.9, 0.6, true), undefined)
  assert.deepEqual(read(), neutral())
  pad(0, 0, 0, true)
  assert.equal(pad(512, 0, 0, true), 'menu')
  pad(0)
  assert.equal(pad(256), 'roster')
  pad(0, 0, 0)
  assert.deepEqual(read(), neutral())
})
