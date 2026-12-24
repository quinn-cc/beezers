import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  decodePrefs,
  defaultPrefs,
  preferenceRanges,
  readPrefs,
  save,
  validatePrefs,
} from '../src/client/profile.js'
import { botTank } from '../src/shared/garage.js'
import { catalog } from './fixture.js'

test('the browser, desktop and reconnect use one preferences validator', () => {
  const prefs = defaultPrefs(catalog)
  prefs.name = 'Tern'
  prefs.volume = 0.37
  prefs.bindings.restart = ['KeyW', '']
  prefs.keyEdges.KeyW = 'up'
  prefs.panelScale = 1.24
  prefs.quality = 'low'
  const values = new Map<string, string>()
  save(prefs, { setItem: (key, value) => values.set(key, value) })
  assert.deepEqual([...values.keys()], ['beezers.profile.v3'])
  const raw = values.get('beezers.profile.v3')!
  const browser = readPrefs(catalog, { getItem: (key) => values.get(key) ?? null })
  assert.deepEqual(browser, prefs)
  assert.deepEqual(decodePrefs(catalog, raw), prefs)
  assert.deepEqual(validatePrefs(catalog, prefs), prefs)
  assert.notEqual(validatePrefs(catalog, prefs).bindings, prefs.bindings)
})

test('settings ranges, reserved vehicles and hidden fields are checked on every load', () => {
  const defaults = defaultPrefs(catalog)
  const dirty = {
    model: botTank.id,
    name: '\u0000',
    attachments: 'yes',
    frameCap: -1,
    quality: 'max',
    admin: true,
    keyEdges: { Unassigned: 'up' },
    bindings: null,
    radarSize: 1.5,
  }
  assert.deepEqual(validatePrefs(catalog, dirty), defaults)
  for (const key of Object.keys(preferenceRanges) as (keyof typeof preferenceRanges)[]) {
    const [min, max] = preferenceRanges[key]
    for (const valid of [min, max]) assert.equal(validatePrefs(catalog, { [key]: valid })[key], valid)
    for (const invalid of [min - 1, max + 1, NaN, Infinity])
      assert.equal(validatePrefs(catalog, { [key]: invalid })[key], defaults[key])
  }
})

test('the desktop canvas shim keeps Auto and an explicit quality always wins', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  try {
    Object.defineProperty(globalThis, 'window', { value: { devicePixelRatio: 1 }, configurable: true })
    assert.equal(decodePrefs(catalog, '{}').quality, 'auto')
    Object.defineProperty(globalThis, 'window', { value: globalThis, configurable: true })
    assert.equal(readPrefs(catalog, { getItem: () => null }).quality, 'low')
    assert.equal(decodePrefs(catalog, '{"quality":"high"}').quality, 'high')
    assert.equal(decodePrefs(catalog, '{"quality":"auto"}').quality, 'auto')
    assert.equal(decodePrefs(catalog, '{"quality":"invalid"}').quality, 'low')
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

test('empty, corrupt and disabled local storage leave current defaults intact', () => {
  const defaults = defaultPrefs(catalog)
  for (const raw of ['', 'null', '[]', '{', 'false', '{}'])
    assert.deepEqual(decodePrefs(catalog, raw), defaults)
  const denied = () => {
    throw Error('Storage disabled')
  }
  assert.deepEqual(readPrefs(catalog, { getItem: denied }), defaults)
  assert.doesNotThrow(() => save(defaults, { setItem: denied }))
})
