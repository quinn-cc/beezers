import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Match } from '../src/server/match.js'
import { blockSchema } from '../src/shared/content.js'
import { warpHeight } from '../src/shared/flag-flight.js'
import { clear, dist, support } from '../src/shared/geometry.js'
import { lineupFor, overBase } from '../src/shared/layout.js'
import { CONTACT_RADIUS, HEIGHT, HZ, LENGTH } from '../src/shared/types.js'
import { catalog, game, place } from './fixture.js'

test('stock worlds scatter all powers on safe ground or supported roofs on every reset', () => {
  const radius = Math.hypot(LENGTH / 2, CONTACT_RADIUS)
  for (const map of Object.values(catalog.maps)) {
    const rules = { ...catalog.defaults, map: map.id, teams: lineupFor(catalog, map), fill: 0 }
    const match = new Match(catalog, rules, 33)
    assert.equal(map.respawnSpread, 'world', map.id)
    let previous = match.frame.pickups
    let total = 0,
      far = 0
    for (let round = 0; round < 5; round++) {
      match.flags.reset()
      const items = match.frame.pickups
      assert.equal(items.length, map.pickups.length, map.id)
      assert.deepEqual(
        new Set(items.map((p) => p.flag)),
        new Set(match.flags.enabled.map((f) => f.id)),
        map.id,
      )
      for (const p of items) {
        const site = map.pickups[p.id]
        const label = map.id + ' #' + p.id
        assert.ok(!site.pool || site.pool.includes(p.flag), label)
        assert.equal(p.y, site.floor ?? 0, label)
        assert.ok(clear(map, p, radius, HEIGHT + warpHeight), label)
        assert.ok(Math.abs(support(map, p) - p.y) < 0.001, label)
        assert.ok(
          items.every((q) => q === p || dist(p, q) >= 6),
          label,
        )
        assert.ok(
          map.bases.every((_, i) => !overBase(map, i, p, 3)),
          label,
        )
        const displacement = dist(p, previous[p.id])
        assert.ok(displacement >= 6, label)
        if (displacement >= Math.min(...map.size) / 5) far++
        total++
      }
      previous = items
    }
    assert.ok(far / total > 0.85, map.id + ' should scatter across the world')
  }
})

test('ordinary grabs move the next arrival away from tanks without changing the pool or its timer', () => {
  const { g, a, b } = game(
    {},
    {
      respawnSpread: 'world',
      pickups: [{ at: [10, 0], cooldown: 8, pool: ['laser'] }],
    },
  )
  const item = g.frame.pickups[0]
  for (let i = 0; i < 24; i++) {
    const last = { ...item }
    place(a, item.x, item.z)
    g.flags.update(a, false, false)
    assert.equal(a.flag, 'laser')
    assert.equal(item.flag, 'laser')
    assert.equal(item.flight?.path, 'arrive')
    assert.equal(item.cooldown, 8)
    assert.ok(dist(item, last) >= 6)
    assert.ok(dist(item, a) >= 9 && dist(item, b) >= 9)
    g.flags.clear(a)
    g.frame.tick += HZ * 8
    g.flags.time()
    assert.equal(item.cooldown, 0)
    assert.equal(item.flight, undefined)
  }
})

test('placement is reproducible per seed and does not advance unrelated game randomness', () => {
  const rules = {
    ...catalog.defaults,
    map: 'apocalypse',
    teams: lineupFor(catalog, catalog.maps.apocalypse),
    fill: 0,
  }
  const a = new Match(catalog, rules, 100),
    b = new Match(catalog, rules, 100)
  const other = new Match(catalog, rules, 101)
  assert.deepEqual(a.frame.pickups, b.frame.pickups)
  assert.notDeepEqual(
    a.frame.pickups.map((p) => p.x),
    other.frame.pickups.map((p) => p.x),
  )
  a.flags.resetMatching(() => true)
  assert.equal(a.random(), b.random())
  b.flags.resetMatching(() => true)
  assert.deepEqual(a.frame.pickups, b.frame.pickups)
})

test('a pinned zone, a restricted pool and a deck with no alternative keep their constraints', () => {
  const { g } = game(
    { flagSettings: { 'guided-missile': { enabled: false } } },
    {
      respawnSpread: 'world',
      blocks: [blockSchema.parse({ at: [0, 0], size: [8, 8], height: 10 })],
      pickups: [
        { at: [24, 3], cooldown: 6, pool: ['fifty-point'], fixed: true },
        { at: [4, 15], cooldown: 6, pool: ['guided-missile'] },
        { at: [0, 0], floor: 10, cooldown: 6, pool: ['laser'] },
      ],
    },
  )
  // No other spot on this isolated deck meets the minimum separation.
  for (let i = 0; i < 3; i++) {
    g.flags.reset()
    assert.deepEqual(
      g.frame.pickups.map((p) => [p.id, p.flag, p.x, p.z, p.y]),
      [
        [0, 'fifty-point', 24, 3, 0],
        [2, 'laser', 0, 0, 10],
      ],
    )
  }
})
