import assert from 'node:assert/strict'
import { test } from 'node:test'
import { catalog } from './fixture.js'
import { Match } from '../src/server/match.js'
import { quickRules } from '../src/server/catalog.js'
import { spawnPoint } from '../src/server/spawn.js'
import { extents } from '../src/shared/motion.js'
import { hullClear, outline } from '../src/shared/hull.js'
import { dist, randomSeed, support } from '../src/shared/geometry.js'
import { basePosition, onBase } from '../src/shared/layout.js'
import { FLAG_RADIUS, TANK_RADIUS } from '../src/shared/types.js'

test('whole-map starts and restarts on every map use safe sites outside pickup and opponent reach', () => {
  for (const map of Object.values(catalog.maps)) {
    const rules = quickRules(catalog, map.id, 'capture', 5)
    assert.equal(rules.randomSpawn, true)
    const g = new Match(catalog, { ...rules, fill: 0, capacity: 24 }, 777)
    const pilots = Array.from({ length: 24 }, (_, i) =>
      g.add('p' + i, 'Pilot ' + i, rules.teams[i % rules.teams.length], 'comet'),
    )
    const quadrants = new Set<string>()
    const all = new Set<string>()
    const rand = randomSeed(38867)
    for (let i = 0; i < 240; i++) {
      const p = pilots[i % pilots.length]
      const { at, yaw } = i < pilots.length ? { at: p, yaw: p.yaw } : spawnPoint(g, p, rand)
      quadrants.add(Math.sign(at.x) + ',' + Math.sign(at.z))
      all.add(Math.round(at.x) + ',' + Math.round(at.z))
      assert.ok(hullClear(map, at, outline(yaw, extents())), map.id)
      assert.ok(Math.abs(support(map, at) - at.y) < 0.01, map.id)
      for (const other of pilots)
        if (other !== p && Math.abs(other.y - at.y) < 5) assert.ok(dist(other, at) > 2 * TANK_RADIUS, map.id)
      for (const item of g.frame.pickups)
        if (Math.abs(item.y - at.y) < 0.1) assert.ok(dist(item, at) > TANK_RADIUS + FLAG_RADIUS, map.id)
      assert.ok(!map.bases.some((_, n) => onBase(map, n, at)), map.id)
    }
    assert.equal(quadrants.size, 4)
    assert.ok(all.size > 229, map.id)
    const before = { ...pilots[0] }
    g.frame.stage = 'play'
    pilots[0].hp = 0
    pilots[0].respawn = 0
    pilots[0].queued = true
    g.advance()
    assert.ok(pilots[0].hp > 0 && dist(before, pilots[0]) > 1, map.id)
  }
})

test('base mode honours the authored start, including raised maps, on first join', () => {
  for (const map of Object.values(catalog.maps)) {
    const rules = quickRules(catalog, map.id, 'capture', 5)
    const g = new Match(catalog, { ...rules, randomSpawn: false, fill: 0 })
    const p = g.add('a', 'Guest', rules.teams[0], 'comet')
    const point = basePosition(map, 0)
    const s = map.basePlatforms?.[0]?.spawn
    assert.deepEqual([p.x, p.y, p.z], s ? [s.at[0], s.floor, s.at[1]] : [point.x, point.y, point.z])
  }
})
