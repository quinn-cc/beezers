import assert from 'node:assert/strict'
import { test } from 'node:test'
import { world } from '../src/shared/geometry.js'
import { basePosition, lineupFor } from '../src/shared/layout.js'
import { at } from '../src/shared/types.js'
import { navigation } from '../src/server/navigation.js'
import { catalog } from './fixture.js'

test('bot routing shares the grid across rooms with different slope limits but skips blocked climbs', () => {
  const map = catalog.maps.ashfall
  const grid = navigation(map)
  const start = at(map.relay)
  const goal = basePosition(map, 0)
  const ramp = map.blocks.find((b) => b.kind === 'ramp')!
  const from = { ...world(0, ramp.size[1] / 2 + 3, ramp), y: ramp.floor }
  const to = { ...world(0, -ramp.size[1] / 2 - 3, ramp), y: ramp.floor + ramp.height }
  assert.ok(grid.direct(from, to))
  assert.ok(!grid.direct(from, to, 0))
  assert.ok(grid.direct(to, from, 0))
  assert.deepEqual(grid.route(start, goal, 0), [])
  assert.ok(grid.route(goal, start, 0).length > 0)
  assert.ok(grid.route(start, goal).length > 0)
})

for (const key of ['ashfall', 'highcross']) {
  const map = catalog.maps[key]
  test(map.name + ' has a drivable path to each base, ground flag site and ground gate', () => {
    assert.equal(lineupFor(catalog, map).length, key === 'ashfall' ? 2 : 4)
    const grid = navigation(map),
      start = at(map.relay)
    const objectives = [
      ...map.bases.map((_, index) => basePosition(map, index)),
      ...map.beacons.map((p) => at(p)),
      ...[...map.pickups, ...map.gates.flat()].filter((s) => !s.floor).map((s) => at(s.at)),
    ]
    for (const end of objectives) {
      const path = grid.route(start, end)
      assert.ok(grid.direct(start, end) || path.length > 0, 'No route to ' + JSON.stringify(end))
      if (end.y > 0) assert.equal(path.at(-1)?.y, end.y, 'Route must end on the deck, not beneath it')
    }
  })
}
