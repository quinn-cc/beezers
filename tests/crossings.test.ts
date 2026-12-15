import assert from 'node:assert/strict'
import { test } from 'node:test'
import { basePosition, lineupFor } from '../src/shared/layout.js'
import { at } from '../src/shared/types.js'
import { navigation } from '../src/server/navigation.js'
import { catalog } from './fixture.js'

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
