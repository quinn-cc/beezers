import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera } from 'three'
import { defaultPrefs } from '../src/client/profile.js'
import { Instruments } from '../src/client/render/instruments.js'
import { paletteFor } from '../src/shared/types.js'
import { game } from './fixture.js'

test('the radar draws the flag cross behind the carrier dot without an extra team pennant', (t) => {
  const { g, a, b } = game()
  const home = g.frame.banners.find((flag) => flag.team === a.team)!
  const color = (team: string) => paletteFor(g.catalog, team).hud
  const prefs = { ...defaultPrefs(g.catalog), labels: false, radarFlags: true }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { value: { devicePixelRatio: 1 }, configurable: true })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  })

  // Record only the colored line segments and fills. The same canvas
  // renderer supplies these marks to desktop and browser players.
  const marks: string[] = []
  let shape = ''
  const pen = {
    fillStyle: '',
    strokeStyle: '',
    beginPath() {
      shape = ''
    },
    lineTo() {
      shape += '-'
    },
    arc() {
      shape = 'dot'
    },
    stroke() {
      if (shape === '-') marks.push('line ' + this.strokeStyle)
    },
    fill() {
      marks.push(shape + ' ' + this.fillStyle)
    },
  }
  const context = new Proxy(pen, { get: (obj, key) => Reflect.get(obj, key) ?? (() => {}) })
  const canvas = { getContext: () => context } as unknown as HTMLCanvasElement
  const hud = new Instruments(
    {
      arena: g,
      camera: new PerspectiveCamera(),
      fx: { beams: { segments: [] } },
      project: () => ({ x: 0, y: 0, front: false }),
    },
    canvas,
  )
  hud.resize(1280, 720)
  const draw = () => {
    marks.length = 0
    hud.draw(a, g.frame, prefs, 0, { x: 0, y: 0, active: false }, false)
  }
  g.frame.banners = [home]
  g.goals.assign(home, b)
  draw()
  const teamMarks = marks.filter((mark) => mark.endsWith(color(a.team)) || mark.endsWith(color(b.team)))
  assert.deepEqual(teamMarks, ['line ' + color(a.team), 'line ' + color(a.team), 'dot ' + color(b.team)])
  g.goals.home(home)
  b.flag = 'wings'
  draw()
  const dot = marks.indexOf('dot ' + color(b.team))
  assert.ok(dot >= 2)
  assert.deepEqual(marks.slice(dot - 2, dot), ['line #fbfff3', 'line #fbfff3'])
  const whiteLines = () => marks.filter((mark) => mark === 'line #fbfff3').length
  const shown = whiteLines()
  prefs.radarFlags = false
  draw()
  assert.equal(whiteLines(), shown - 2)
  assert.ok(marks.includes('dot ' + color(b.team)))
  b.flag = ''
  g.goals.assign(home, b)
  b.x = 9999
  draw()
  assert.ok(marks.includes('--- ' + color(a.team)), 'off-screen objective arrow')
})
