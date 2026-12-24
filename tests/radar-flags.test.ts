import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera } from 'three'
import { defaultPrefs } from '../src/client/profile.js'
import { Instruments, panelLayout, radarFlagOpacity, radarTank } from '../src/client/render/instruments.js'
import { extents } from '../src/shared/motion.js'
import { radarRange } from '../src/shared/vision.js'
import { blockSchema } from '../src/shared/content.js'
import { paletteFor } from '../src/shared/types.js'
import { game } from './fixture.js'

function radar(t: TestContext) {
  const { g, a, b } = game({}, { blocks: [] })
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
  const opacity: number[] = []
  const stack: number[] = []
  const dots: number[] = []
  let nose = 0
  let shape = ''
  const pen = {
    globalAlpha: 1,
    save() {
      stack.push(this.globalAlpha)
    },
    restore() {
      this.globalAlpha = stack.pop()!
    },
    fillStyle: '',
    strokeStyle: '',
    beginPath() {
      shape = ''
    },
    moveTo(x: number, y: number) {
      if (!x) nose = -y
    },
    lineTo() {
      shape += '-'
    },
    arc(_x: number, _y: number, radius: number) {
      shape = 'dot'
      dots.push(radius)
    },
    stroke() {
      if (shape === '-') {
        marks.push('line ' + this.strokeStyle)
        opacity.push(this.globalAlpha)
      }
    },
    fill() {
      marks.push(shape + ' ' + this.fillStyle)
      opacity.push(this.globalAlpha)
    },
  }
  const context = new Proxy(pen, { get: (obj, key) => Reflect.get(obj, key) ?? (() => {}) })
  const canvas = { getContext: () => context } as unknown as HTMLCanvasElement
  const hud = new Instruments(
    {
      arena: g,
      flagLabels: [],
      camera: new PerspectiveCamera(),
      fx: { beams: { segments: [] } },
      project: () => ({ x: 0, y: 0, front: false }),
    },
    canvas,
  )
  hud.resize(1280, 720)
  const draw = () => {
    dots.length = marks.length = opacity.length = 0
    hud.draw(a, g.frame, prefs, 0, { x: 0, y: 0, active: false }, false)
    assert.equal(stack.length, 0)
    return { nose, dot: dots.at(-1)! }
  }
  return { g, a, b, draw, marks, prefs, opacity }
}

test('loose powers and objectives fade with absolute deck separation while tank colors stay solid', (t) => {
  const { g, a, b, draw, marks, opacity } = radar(t)
  a.y = 30
  const flag = g.frame.teamFlags[0]
  g.frame.teamFlags = [flag]
  const item = { id: 0, x: 4, y: a.y, z: 0, cooldown: 0, flag: 'shield' }
  g.frame.pickups = [item]
  const tint = paletteFor(g.catalog, flag.team).hud
  const alpha = (mark: string) => opacity[marks.lastIndexOf(mark)]
  const heights = [0, 3, 12, 24, 100]
  assert.equal(radarFlagOpacity(0), 1)
  assert.ok(radarFlagOpacity(100) > 0)
  for (const [i, h] of heights.entries()) {
    if (i) assert.ok(radarFlagOpacity(h) < radarFlagOpacity(heights[i - 1]))
    item.y = a.y + h
    flag.y = a.y - h
    draw()
    assert.equal(alpha('line #fbfff3'), radarFlagOpacity(h))
    assert.equal(alpha('line ' + tint), radarFlagOpacity(h))
    assert.equal(alpha('dot ' + paletteFor(g.catalog, b.team).hud), 1)
  }
  g.frame.pickups = []
  g.goals.assign(flag, b)
  b.y = a.y + 20
  draw()
  assert.equal(alpha('line ' + tint), radarFlagOpacity(20))
  b.x = 2000
  draw()
  assert.equal(alpha('--- ' + tint), radarFlagOpacity(20))
  g.goals.home(flag)
  b.x = 0
  b.flag = 'wings'
  b.y = a.y - 20
  draw()
  assert.equal(alpha('line #fbfff3'), radarFlagOpacity(20))
  assert.equal(alpha('dot ' + paletteFor(g.catalog, b.team).hud), 1)
})

test('the player and other tanks grow with radar zoom and converge on their world footprint', (t) => {
  const { g, prefs, draw, b } = radar(t)
  const size = extents()
  const r = panelLayout(1280, 720, prefs, false).side / 2
  const unit = Math.max(0.68, Math.min(1.75, r / 130))
  let last = { dot: 0, nose: 0 }
  for (let zoom = 2; zoom >= -2; zoom -= 0.25) {
    prefs.radar = zoom
    const k = r / radarRange(Math.max(...g.map.size), zoom)
    const now = draw()
    assert.ok(now.dot > last.dot && now.nose > last.nose)
    const marker = radarTank(size, k, unit)
    assert.equal(now.dot, marker.radius)
    assert.equal(now.nose, marker.halfLength)
    last = now
  }
  const close = radarTank(size, 12, 1)
  assert.ok(Math.abs(close.halfLength / 12 - size.length) < 0.1)
  assert.ok(Math.abs(close.halfWidth / 12 - size.r) < 0.1)
  assert.ok(Math.abs(Math.PI * (close.radius / 12) ** 2 - 4 * size.length * size.r) < 0.2)
  b.flag = 'tiny'
  assert.ok(draw().dot < last.dot)
})

test('radar arrows only mark ramps the room allows tanks to climb', (t) => {
  const { g, draw, marks } = radar(t)
  const ramp = blockSchema.parse({ kind: 'ramp', at: [0, 0], size: [20, 12], height: 12 })
  g.map.blocks.push(ramp, { ...ramp, at: [32, 0], height: 3 })
  for (const [limit, arrows] of [
    [30, 1],
    [45, 2],
    [0, 0],
  ]) {
    g.catalog.physics.maxSlope = limit
    draw()
    assert.equal(marks.filter((m) => m === 'line #f1dfb7dd').length, arrows * 2)
  }
})

test('the radar draws the flag cross behind the carrier dot without an extra team pennant', (t) => {
  const { g, a, b, draw, marks, prefs } = radar(t)
  const home = g.frame.teamFlags.find((flag) => flag.team === a.team)!
  const color = (team: string) => paletteFor(g.catalog, team).hud
  g.frame.teamFlags = [home]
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
  g.frame.pickups = [{ id: 0, x: 4, y: 0, z: 0, cooldown: 0, flag: 'shield' }]
  draw()
  assert.equal(whiteLines(), shown + 2)
  prefs.radarFlags = false
  draw()
  assert.equal(whiteLines(), shown, 'H only hides loose flags')
  assert.equal(marks.filter((m) => m === 'line ' + color(a.team)).length, 2, 'home flag remains visible')
  assert.ok(marks.includes('dot ' + color(b.team)))
  b.flag = ''
  draw()
  assert.equal(whiteLines(), shown - 2)
  g.goals.assign(home, b)
  draw()
  assert.equal(
    marks.filter((m) => m === 'line ' + color(a.team)).length,
    2,
    'carried team flag stays visible',
  )
  b.x = 9999
  draw()
  assert.ok(marks.includes('--- ' + color(a.team)), 'off-screen objective arrow')
})
