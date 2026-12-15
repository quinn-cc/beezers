import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { defineFlag, type FlagInfo, type Traits } from '../src/shared/blueprints.js'
import { FlightGear } from '../src/client/render/flight-gear.js'
import { blockSchema, appearanceSchema } from '../src/shared/content.js'
import { loadCatalog } from '../src/server/catalog.js'
import { defaultPrefs, readPrefs } from '../src/client/profile.js'
import { game, equip, catalog, step } from './fixture.js'

const info: FlagInfo = {
  id: 'display',
  name: 'Display',
  family: 'guard',
  color: '#c0c0c0',
  code: 'D9',
  description: 'Appearance test',
}
const trim: NonNullable<Traits['appearance']> = {
  modules: [
    {
      id: 'crown',
      anchor: 'turret',
      pivot: [0, 2.2, 0],
      motion: { source: 'steering', axis: 'y', degrees: 15 },
      parts: [{ shape: 'hoop', paint: 'gold', at: [0, 0, 0], size: [1, 0.16, 1] }],
    },
  ],
}

test('a visual style composes with other traits and can use a replacement model', () => {
  const f = defineFlag(
    info,
    { appearance: { model: 'badger', hideNose: true } },
    { motion: { jumps: 2 }, appearance: trim },
  )
  assert.equal(f.motion.jumps, 2)
  assert.equal(f.appearance?.model, 'badger')
  assert.equal(f.appearance?.hideNose, true)
  assert.equal(f.appearance?.modules[0].motion?.source, 'steering')
  assert.deepEqual(f.appearance?.modules[0].rotate, [0, 0, 0])
  assert.equal(defineFlag(info, { appearance: trim }).appearance?.modules.length, 1)
  assert.deepEqual(defineFlag(info, { appearance: { model: 'badger' } }).appearance?.modules, [])
  assert.equal(defineFlag(info, { motion: { speed: 1.2 } }).appearance, undefined)
})
test('attachment constraints reject ambiguous mounts and unbounded geometry', () => {
  const m = trim.modules![0],
    p = m.parts[0]
  const uses = (part: unknown) => ({ modules: [{ ...m, parts: [part] }] })
  for (const input of [
    {},
    { modules: [] },
    { hideNose: false },
    { modules: [m, m] },
    { modules: [{ ...m, anchor: 'missing' }] },
    { modules: [{ ...m, parts: [] }] },
    { modules: [{ ...m, motion: { source: 'time', axis: 'z', degrees: Infinity } }] },
    {
      modules: [
        { ...m, parts: Array(40).fill(p) },
        { ...m, id: 'crown-b', parts: Array(33).fill(p) },
      ],
    },
    { modules: [{ ...m, parts: Array(49).fill(p) }] },
    { modules: Array.from({ length: 9 }, (_, i) => ({ ...m, id: 'cap-' + i })) },
    uses({ ...p, spin: { axis: 'y', degreesPerSecond: 30 } }),
    uses({ ...p, shape: 'mast' }),
    uses({ ...p, shape: 'badge' }),
    uses({ ...p, script: 'run' }),
    uses({ ...p, size: [1, -1, 1] }),
  ])
    assert.equal(appearanceSchema.safeParse(input).success, false, JSON.stringify(input))
})
test('catalog links each replacement to a known model and includes it in the version', (t) => {
  const path = mkdtempSync(join(tmpdir(), 'skytreads-fit-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  cpSync('content', path, { recursive: true })
  const save = (model: string) =>
    writeFileSync(
      join(path, 'flags', 'wings.json'),
      JSON.stringify({ ...catalog.flags.wings, appearance: { model } }),
    )
  save('comet')
  assert.notEqual(loadCatalog(path).catalog.revision, catalog.revision)
  save('nowhere')
  assert.throws(() => loadCatalog(path), /unknown replacement model nowhere/)
})
test('pickup, movement, jump, fire, contact and drop have identical authoritative state with or without fittings', () => {
  for (const flag of Object.values(catalog.flags).filter((f) => f.appearance)) {
    const run = (on: boolean) => {
      const { g, a } = game()
      if (!on) g.catalog.flags[flag.id] = { ...flag, appearance: undefined }
      equip(g, a, flag.id)
      assert.equal(a.flag, flag.id)
      assert.equal(a.model, 'comet')
      const inputs = [
        { drive: 1 },
        { drive: 1, jump: true },
        { drive: 1, fire: true },
        { drive: 1 },
        { turn: 1 },
        { drop: true },
      ]
      const trace = []
      for (const input of inputs) {
        step(g, 20, a, input)
        trace.push(structuredClone(g.frame))
        assert.equal(a.model, 'comet')
      }
      return trace
    }
    assert.deepEqual(run(true), run(false), flag.id)
  }
})
test('players can disable fittings while keeping a garage selection, including across catalog changes', () => {
  const prefs = defaultPrefs(catalog)
  assert.equal(prefs.attachments, true)
  assert.equal(prefs.previewFlag, '')
  const read = (previewFlag: string) =>
    readPrefs(catalog, { getItem: () => JSON.stringify({ previewFlag, attachments: false }) })
  assert.equal(read('wings').previewFlag, 'wings')
  assert.equal(read('wings').attachments, false)
  assert.equal(read('removed').previewFlag, '')
  assert.equal(read('constructor').previewFlag, '')
})

test('flight-only attachments respond to a jump and pump, stow before contact and ignore driving off a ledge', () => {
  const { a, g } = game()
  const flag = g.catalog.flags.wings,
    gear = new FlightGear()
  const pose = () => gear.sample(a, flag, g.map)
  assert.ok(flag.appearance?.flightOnly)
  equip(g, a, flag.id)
  for (let i = 0; i < 9; i++) {
    step(g, 1, a, { drive: 1 })
    assert.equal(pose(), 0)
  }
  Object.assign(a, { y: 8, vy: -1, grounded: false })
  assert.equal(pose(), 0)
  step(g, 1, a, { jump: true })
  assert.ok(a.vy > 0)
  assert.equal(pose(), 1)
  Object.assign(a, { jumps: 0, y: 3, vy: -14 })
  const approach = pose()
  assert.ok(approach > 0 && approach < 1)
  step(g, 1, a, { jump: true })
  assert.equal(pose(), 1)
  let last = 1
  for (let n = 0; n < 360 && !a.grounded; n++) {
    step(g, 1)
    const next = pose()
    if (a.vy < 0) {
      assert.ok(next <= last + 1e-5)
      assert.ok(last - next < 0.12, 'The wheels should roll smoothly into the landing')
    }
    last = next
  }
  assert.ok(a.grounded)
  assert.equal(last, 0)
  assert.equal(pose(), 0)
  assert.equal(gear.sample(a, g.catalog.flags.laser, g.map), 1)
})
test('fittings predict touchdown above roofs and sloped floors using the driving collision footprint', () => {
  const { g, a } = game(
    {},
    {
      blocks: [
        blockSchema.parse({ at: [0, 0], size: [18, 24], height: 9 }),
        blockSchema.parse({ at: [45, 0], size: [18, 24], height: 12, kind: 'ramp' }),
      ],
    },
  )
  const gear = new FlightGear(),
    flag = catalog.flags.wings
  for (const [x, y] of [
    [0, 9],
    [45, 6],
    [10.1, 9],
  ]) {
    Object.assign(a, { x, y: y + 4, z: 0, vy: 5, grounded: false })
    assert.equal(gear.sample(a, flag, g.map), 1)
    a.vy = -14
    a.y = y + 1.35
    const half = gear.sample(a, flag, g.map)
    assert.ok(half > 0 && half < 1, 'near a landing surface at ' + x)
    a.y = y + 0.06
    assert.equal(gear.sample(a, flag, g.map), 0)
    a.grounded = true
    assert.equal(gear.sample(a, flag, g.map), 0)
  }
})
