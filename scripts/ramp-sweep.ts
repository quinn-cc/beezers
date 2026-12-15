// Exercise an isolated ramp and the wider road it serves. Starting either
// above or below the join covers both diagonal directions and turning.
import assert from 'node:assert/strict'
import { loadCatalog } from '../src/server/catalog.js'
import { Match } from '../src/server/match.js'
import { drivingTop, hullClear, hullSupport, outline } from '../src/shared/hull.js'
import { initialMotion, move, extents } from '../src/shared/motion.js'
import { clear, DEG, world, joinsCrest } from '../src/shared/geometry.js'
import { neutral, DT } from '../src/shared/types.js'
const { catalog } = loadCatalog()
const base = catalog.maps.midnight
const ramp = base.blocks.find((b) => b.kind === 'ramp')!
const deck = base.blocks.find((b) => joinsCrest(ramp, b))!
const map = { ...base, blocks: [deck, ramp], pads: [], gates: [], pickups: [] }
const game = new Match(
  { ...catalog, maps: { ...catalog.maps, midnight: map } },
  { ...catalog.defaults, map: map.id, fill: 0, flags: 'none' },
)
const driver = game.add('me', 'Driver', game.rules.teams[0], 'comet')
let poses = 0,
  routes = 0,
  maxStep = 0
const size = extents()
const tickDistance = catalog.physics.speed * DT
for (const ascending of [true, false])
  for (const turn of [-1, 0, 1])
    for (const edge of [1, -1])
      for (let u = 0; u <= ramp.size[0] / 2 + 3; u += 0.25)
        for (let angle = -85; angle <= 85; angle += 5) {
          const start = world(u * edge, -ramp.size[1] * 0.5 + (ascending ? 7 : -5), ramp)
          const yaw = (ramp.yaw + angle + (ascending ? 0 : 180)) * DEG
          const h = outline(yaw, size)
          const y = ascending ? drivingTop(map, start, h, ramp) : deck.floor + deck.height
          Object.assign(driver, initialMotion({ ...start, y }, yaw))
          if (!hullClear(map, driver, h) || Math.abs(hullSupport(map, driver, h) - y) > 0.001) continue
          const command = { ...neutral(), turn, drive: 1 }
          routes++
          for (let tick = 0; tick < 34; tick++) {
            const { x, y, z } = driver
            move(driver, command, game)
            poses++
            const distance = Math.hypot(driver.x - x, driver.z - z)
            const step = Math.abs(driver.y - y)
            maxStep = Math.max(step, maxStep)
            if (
              distance > tickDistance + 0.001 ||
              step > 0.24 ||
              !clear(map, driver, size.r - 0.015, size.h - 0.015) ||
              !hullClear(map, driver, outline(driver.yaw, size))
            ) {
              throw Error(
                JSON.stringify({
                  ascending,
                  angle,
                  turn,
                  u,
                  edge,
                  tick,
                  distance,
                  step,
                  before: [x, y, z],
                  driver,
                }),
              )
            }
            if (!driver.grounded && driver.y < deck.floor + 0.3) break
          }
        }
assert.ok(poses >= 600000)
console.log({ routes, poses, maxStep })
