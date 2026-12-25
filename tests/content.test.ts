import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkLayout, loadCatalog, validateRules } from '../src/server/catalog.js'
import { Match } from '../src/server/match.js'
import { blockSchema, flagSchema, partSchema } from '../src/shared/content.js'
import { paletteFor } from '../src/shared/types.js'
import { catalog, step } from './fixture.js'

test('a standalone content pack adds a new model, palette, team, map and composed flag', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'beezers-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  cpSync('content', dir, { recursive: true })
  const add = (folder: string, data: { id: string } & Record<string, unknown>) =>
    writeFileSync(join(dir, folder, data.id + '.json'), JSON.stringify(data))
  add('palettes', { ...catalog.palettes.coral, id: 'dusk', body: '#881188' })
  add('teams', { name: 'Owls', id: 'owls', symbol: 'moon', order: 9, palette: 'dusk' })
  add('models', { ...catalog.models.comet, id: 'rocket', name: 'Rocket', number: '70' })
  add('flags', {
    name: 'Jelly',
    id: 'jelly',
    code: 'JY',
    family: 'drive',
    description: 'Dash to heal and fire a fan.',
    color: '#ef55ff',
    duration: 12,
    motion: { dashRate: 2 },
    shot: { count: 4, spread: 28 },
    chassis: { onDash: 'heal' },
  })
  add('maps', {
    ...catalog.maps.windward,
    id: 'evening',
    pickups: [{ at: catalog.maps.windward.bases[0], pool: ['jelly'], fixed: true }],
  })
  const pack = loadCatalog(dir).catalog
  pack.physics.health = 3
  pack.physics.dashCooldown = 3
  const rules = validateRules(pack, {
    ...pack.defaults,
    map: 'evening',
    randomSpawn: false,
    teams: ['owls', 'rays'],
  })
  const match = new Match(pack, rules)
  const p = match.add('p', 'Test', 'owls', 'rocket')
  assert.equal(p.team, 'owls')
  assert.equal(p.model, 'rocket')
  assert.equal(paletteFor(pack, p.team).body, '#881188')
  assert.equal(match.map.id, 'evening')
  match.frame.stage = 'play'
  p.hp = 1
  step(match, 1)
  assert.equal(p.flag, 'jelly')
  step(match, 1, p, { fire: true, dash: true })
  assert.equal(p.hp, 2)
  assert.equal(p.dashCd, pack.physics.dashCooldown / 2)
  assert.equal(match.frame.shots.length, 4)
  add('flags', { ...pack.flags.jelly, id: 'duplicate' })
  assert.throws(() => loadCatalog(dir), /Duplicate flag code/)
  add('flags', { ...pack.flags.jelly, id: 'duplicate', code: 'ZZZ', script: 'invalid' })
  assert.throws(() => loadCatalog(dir), /duplicate.json/)
  add('flags', {
    ...pack.flags.jelly,
    id: 'duplicate',
    code: 'ZZZ',
    practice: { distance: 24, carry: 'missing' },
  })
  assert.throws(() => loadCatalog(dir), /unknown practice flag missing/)
})
test('invalid or ambiguous rules and map references fail before launch', () => {
  const defaults = catalog.defaults
  for (const patch of [
    { map: 'void' },
    { teams: ['rays', 'rays'] },
    { teams: ['owls', 'rays'] },
    { fill: 13 },
    { capacity: 2, fill: 2 },
    { goal: -1 },
    { capacity: 41 },
    { extra: 1 },
  ]) {
    assert.throws(() => validateRules(catalog, { ...defaults, ...patch }))
  }
  const map = catalog.maps.windward
  assert.throws(
    () => checkLayout({ ...map, pickups: [{ at: [0, 0], pool: ['missing'], cooldown: 1 }] }, catalog.flags),
    /Unknown flag/,
  )
  assert.throws(
    () =>
      checkLayout(
        {
          ...map,
          bases: [
            [0, 0],
            [0, 0],
          ],
        },
        catalog.flags,
      ),
    /separate/,
  )
  assert.throws(
    () =>
      checkLayout(
        { ...map, blocks: [blockSchema.parse({ at: map.bases[0], size: [8, 8], height: 7 })] },
        catalog.flags,
      ),
    /Base/,
  )
  assert.throws(
    () =>
      checkLayout(
        { ...map, blocks: [blockSchema.parse({ at: [215, 215], size: [13, 12], height: 4, yaw: 30 })] },
        catalog.flags,
      ),
    /outside/,
  )
  assert.throws(() => flagSchema.parse({ ...catalog.flags.burrow, shot: { count: 999 } }))
})
test('part geometry checks reject invalid tracks, unsupported animation and degenerate profiles', () => {
  const base = { paint: 'body', at: [0, 0, 0], size: [1, 1, 1] }
  for (const part of [
    { shape: 'tracks' },
    { shape: 'eyes', spin: { axis: 'z', degreesPerSecond: 180 } },
    { shape: 'lathe' },
    {
      shape: 'lathe',
      profile: [
        [0, 0],
        [-0.2, 0.4],
        [0, 0.5],
      ],
    },
    {
      shape: 'extrude',
      profile: [
        [0, 0],
        [0, 0.5],
        [0, 0.2],
      ],
    },
    {
      shape: 'extrude',
      profile: [
        [0, 0],
        [0, 0.5],
        [0.3, 0],
        [0, 0],
      ],
    },
  ])
    assert.throws(() => partSchema.parse({ ...base, ...part }))
})
test('model cross sections require ordered rings with valid bevels on a loft', () => {
  const p = Object.values(catalog.models)
    .flatMap((m) => m.parts)
    .find((p) => p.shape === 'loft')!
  assert.ok(p && p.sections)
  assert.ok(partSchema.safeParse(p).success)
  const [low, high] = p.sections
  for (const sections of [
    undefined,
    [low],
    [high, low],
    [low, low],
    [[low[0], 1, 0, 0, 0.1], high],
    [[low[0], 1, 1, 0, 0.51], high],
  ]) {
    assert.equal(partSchema.safeParse({ ...p, sections }).success, false)
  }
  assert.equal(partSchema.safeParse({ ...p, shape: 'round' }).success, false)
})
