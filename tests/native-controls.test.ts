import assert from 'node:assert/strict'
import { test } from 'node:test'
import { catalog } from './fixture.js'
import { defaultPrefs } from '../src/client/profile.js'
import { Controls } from '../native/src/controls.js'
import { neutral as idle } from '../src/shared/types.js'
const neutral = () => ({ ...idle(), held: false, use: false, identify: false })

test('a parked cursor cannot steer on spawn, and spawn follows the restart binding', () => {
  const prefs = defaultPrefs(catalog)
  prefs.bindings.restart = ['KeyW', '']
  const c = new Controls(prefs)
  const move = (x: number) => c.event({ type: 'move', x: x / 1280, y: 0.5, button: 0, age: 0 }, 1280, 720)
  const read = (dead = false) => c.sample(Infinity, dead, 1280, 720)
  move(120)
  move(1250)
  assert.equal(read(true).turn, 0)
  move(800)
  move(1160)
  for (const code of [21, 24, 26]) {
    c.event({ type: 'down', code, repeat: false, age: 0, mod: 0 }, 1280, 720)
    assert.equal(read(true).identify, code === 26)
    c.event({ type: 'up', code, repeat: false, age: 0, mod: 0 }, 1280, 720)
  }
  assert.deepEqual(read(), neutral())
  move(1160)
  move(1159)
  assert.deepEqual(read(), neutral())
  move(1120)
  assert.equal(read().turn, 1)
})

test('jump repeats on landing while steering, leaving midair jumps for a new press', () => {
  const c = new Controls(defaultPrefs(catalog))
  const key = (type: 'down' | 'up', code: number) =>
    c.event({ type, code, repeat: false, age: 0, mod: 0 }, 1280, 720)
  const read = (grounded: boolean) => c.sample(Infinity, false, 1280, 720, grounded)
  key('down', 12) // I
  key('down', 44) // Space
  assert.ok(read(true).jump)
  assert.ok(!read(false).jump)
  assert.ok(read(false).drive > 0)
  assert.ok(read(true).jump)
  assert.ok(!read(false).jump)
  key('up', 44)
  key('down', 44)
  assert.ok(read(false).jump)
  key('up', 44)
  assert.ok(!read(true).jump)
  key('down', 43) // Tab is the second binding.
  assert.ok(read(true).jump)
  c.reset()
  assert.deepEqual(read(true), neutral())
})

test('fullscreen steering uses drawable pixels independently of panel resolution', () => {
  const c = new Controls(defaultPrefs(catalog))
  const move = (x: number, y: number, width: number, height: number) =>
    c.event({ type: 'move', x, y, button: 0, age: 0 }, width, height)
  move(0.5, 0.5, 2400, 1350)
  move(0.5, 0.5, 2880, 1800)
  assert.equal(c.pointer.active, false)
  // At 150% scaling, 30 logical pixels is 45 drawable pixels. WebKit
  // independently uses a 1600×1000 panel for this 1920×1200 window.
  move(990 / 1920, 570 / 1200, 2880, 1800)
  assert.equal(c.pointer.active, true)
  assert.equal(c.pointer.x, 45)
  assert.ok(Math.abs(c.pointer.y + 45) < 1e-9)
  move(0.5, 0.5, 2400, 1350)
  assert.deepEqual(c.pointer, { x: 0, y: 0, active: true })
})

test('native pointer lock accumulates relative motion and releases when a menu opens', () => {
  const prefs = defaultPrefs(catalog)
  prefs.steering = 'lock'
  const calls: boolean[] = []
  const c = new Controls(prefs, (enable) => {
    calls.push(enable)
    return enable
  })
  const mouse = { x: 16 / 1280, y: 13 / 720, button: 1, age: 0 }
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
  pad(0)
  assert.equal(c.usingGamepad, false)
  pad(1 | 2 | 4 | 8 | 32 | 128, 0.75, -0.8)
  assert.equal(c.usingGamepad, true)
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
  c.event({ type: 'down', code: 7, repeat: false, age: 0, mod: 0 }, 1280, 720)
  assert.equal(c.usingGamepad, false)
  assert.equal(read().use, true)
})
