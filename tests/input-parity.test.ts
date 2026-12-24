import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { Controls as Browser, type Shortcut } from '../src/client/input.js'
import { Controls as Desktop, codeOf, quitsGame } from '../native/src/controls.js'
import { defaultPrefs } from '../src/client/profile.js'
import { cockpitZoom } from '../src/shared/vision.js'
import { catalog } from './fixture.js'

// Exercise the real DOM listeners and SDL event adapter against one input
// sequence. No window, graphics backend or connected controller is required.
function adapters(t: TestContext) {
  const width = 1024,
    height = 512
  const target = new EventTarget()
  const pad = {
    mapping: 'standard',
    buttons: Array.from({ length: 10 }, () => ({ pressed: false })),
    axes: [0, 0],
  }
  for (const [key, value] of Object.entries({
    window: target,
    document: new EventTarget(),
    navigator: { getGamepads: () => [pad] },
    innerWidth: width,
    innerHeight: height,
    HTMLInputElement: class {},
    HTMLTextAreaElement: class {},
    HTMLSelectElement: class {},
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  const prefs = defaultPrefs(catalog)
  prefs.response = 'direct'
  const keys: Shortcut[] = []
  const web = new Browser(
    target as HTMLCanvasElement,
    () => prefs,
    (key) => keys.push(key),
  )
  const desktop = new Desktop(prefs)
  const emit = (type: string, data: object) =>
    target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), data))
  function key(scan: number, type: 'down' | 'up' = 'down', mod = 0, repeat = false) {
    emit('key' + type, {
      code: codeOf(scan),
      shiftKey: !!(mod & 3),
      ctrlKey: !!(mod & 192),
      altKey: !!(mod & 768),
      repeat,
    })
    const action = desktop.event({ type, code: scan, mod, repeat, age: 0 }, width, height)
    assert.deepEqual(keys.splice(0), action ? [action] : [])
    return action
  }
  function read(dead = false, grounded = false, zoom = 1) {
    assert.equal(web.firePending, desktop.firePending)
    const sample = web.read(dead, Infinity, grounded, zoom)
    assert.deepEqual(sample, desktop.sample(Infinity, dead, width, height, grounded, zoom))
    return sample
  }
  function move(x: number, dx: number) {
    emit('pointermove', { clientX: x, clientY: height / 2, movementX: dx, movementY: 0 })
    desktop.event({ type: 'move', x: x / width, y: 0.5, age: 0, button: 0 }, width, height)
    assert.deepEqual(web.pointer, desktop.pointer)
  }
  function controller(buttons: number, drive = 0, turn = 0) {
    pad.buttons.forEach((button, i) => (button.pressed = !!(buttons & (1 << i))))
    pad.axes = [turn, -drive]
    const shortcut = desktop.gamepad({ type: 'pad', age: 0, buttons, drive, turn }, false)
    const sample = read()
    assert.deepEqual(keys.splice(0), shortcut ? [shortcut] : [])
    return sample
  }
  return { web, desktop, emit, key, prefs, read, move, controller }
}

test('DOM and SDL agree on bindings, chords, release actions, repeats and binocular steering', (t) => {
  const { web, desktop, emit, key, prefs, read } = adapters(t)
  assert.equal(key(11), 'radarFlags') // H
  assert.equal(key(11, 'down', 0, true), undefined)
  assert.equal(key(21, 'down', 1), 'radar') // Shift+R
  assert.equal(key(21), undefined)
  assert.ok(read().identify)
  assert.equal(key(75, 'down', 0, true), 'upPage')
  assert.equal(key(56), 'slash')
  assert.equal(key(5), 'binoculars')
  key(15) // L
  assert.equal(read().turn, 1)
  assert.equal(read(false, false, cockpitZoom(1, 'binoculars')).turn, 0.25)
  key(15, 'up')
  prefs.keyEdges.KeyH = 'both'
  assert.equal(key(11), 'radarFlags')
  assert.equal(key(11, 'up'), 'radarFlags')
  prefs.keyEdges.KeyF = 'up'
  key(9)
  assert.equal(read().fire, false)
  key(9, 'up')
  assert.equal(read().fire, true)
  assert.equal(read().held, false)
  key(9, 'down', 64) // Ctrl+F stays with the platform.
  key(9, 'up')
  assert.ok(!read().fire)
  key(9)
  web.suspend(true)
  desktop.reset()
  assert.equal(emit('keydown', { code: 'KeyI' }), true)
  web.suspend(false)
  key(9, 'up')
  assert.ok(!read().fire)
  assert.equal(read().drive, 0)
  web.dispose()
})

test('mouse takeover, landing, sub-tick touch taps and gamepad edges match on both clients', (t) => {
  const { web, desktop, key, read, move, controller } = adapters(t)
  read(true)
  move(50, 0)
  assert.equal(read().turn, 0)
  move(50, 0)
  move(55, 5)
  assert.equal(read().turn, 0)
  move(65, 10)
  assert.equal(read().turn, -1)
  key(12) // I takes over from the parked mouse.
  key(44)
  assert.equal(read(false, true).jump, true)
  assert.equal(read().jump, false)
  const landing = read(false, true)
  assert.ok(landing.jump && landing.drive && !landing.turn)
  key(44, 'up')
  key(12, 'up')
  for (const held of [true, false]) {
    web.holdFire(held)
    desktop.touch = { ...desktop.touch, fire: held }
  }
  assert.ok(read().fire)
  assert.ok(!read().fire)
  web.tap('context')
  desktop.tap('context')
  assert.ok(read(true).identify)
  const first = controller(128 | 1 | 32, 0.9, -0.5)
  assert.ok(first.jump && first.fire && first.held && first.use)
  const second = controller(128 | 1 | 32, 0.14, -0.14)
  assert.ok(!second.jump && !second.fire && second.held && !second.drive && !second.turn)
  assert.ok(!controller(0).held)
  controller(256)
  controller(512)
  controller(512)
  web.dispose()
})

test('desktop fast quit accepts plain F12 even with lock keys on', () => {
  const key = { type: 'down', code: 69, mod: 0, repeat: false, age: 0 } as const
  assert.ok(quitsGame(key))
  assert.ok(quitsGame({ ...key, mod: 8192 }))
  assert.ok(!quitsGame({ ...key, mod: 1 }))
  assert.ok(!quitsGame({ ...key, code: 68 }))
  assert.ok(!quitsGame({ ...key, type: 'up' }))
})
