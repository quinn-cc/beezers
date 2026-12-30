import { lineupFor } from '../src/shared/layout.js'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { loadCatalog } from '../src/server/catalog.js'
import { Match } from '../src/server/match.js'
import { clear } from '../src/shared/geometry.js'
import { hullClear, outline } from '../src/shared/hull.js'
import { extents } from '../src/shared/motion.js'
import { drivesThrough, pairKey } from '../src/shared/flag-pairs.js'
import { alive, HZ, BROADCAST_EVERY } from '../src/shared/types.js'
import { encode, decode } from '../src/shared/wire.js'

// Six simulated minutes per island, with 24 seats, join/leave churn, round
// transitions, ricochets and alternating Pilot, Ace and Neural AI. Kept separate from the
// loopback benchmark, which exercises real connections at wall-clock speed.
const { catalog } = loadCatalog()
let maxShots = 0,
  joins = 0,
  rounds = 0,
  seconds = 0,
  reads = 0,
  checked = 0
const seen = new Set<string>()
const seed = Number(process.argv[2] ?? 155)
assert.ok(Number.isSafeInteger(seed))
for (const [i, map] of Object.keys(catalog.maps).entries()) {
  const match = new Match(
    catalog,
    {
      ...catalog.defaults,
      capacity: 24,
      fill: 24,
      mode: i % 2 ? 'relay' : 'capture',
      map,
      teams: lineupFor(catalog, catalog.maps[map]),
      ricochet: true,
      goal: 2,
      difficulty: (['neural', 'ace', 'pilot'] as const)[i % 3],
      friendlyFire: i === 3,
    },
    i + seed,
  )
  match.fill()
  const f = match.frame
  const slots = match.map.plugins?.includes('double-flags') ? 2 : 1
  for (let t = 0; t < 360 * HZ; t++) {
    if (t % 300 === 7) {
      match.add('probe' + t, 'Guest', match.rules.teams[joins % match.rules.teams.length], 'comet')
      joins++
    }
    if (t % 300 === 290) {
      match.remove('probe' + (t - 283))
      match.fill()
    }
    match.advance()
    assert.equal(f.pilots.length, 24)
    maxShots = Math.max(maxShots, f.shots.length)
    for (const p of f.pilots) {
      assert.ok(Number.isFinite(p.x + p.y + p.z + p.yaw + p.pitch + p.bank + p.vx + p.vz + p.vy))
      assert.ok(p.hp >= 0 && p.hp <= catalog.physics.health)
      const held = match.flags.held(p)
      assert.ok(held.length + Number(!!p.teamFlag) <= slots, 'map flag capacity')
      assert.equal(held.length, p.pair ? 2 : Number(!!p.flag))
      if (p.pair) {
        const [first, last] = p.pair
        assert.notEqual(first.flag, last.flag)
        assert.equal(p.flag, pairKey(first.flag, last.flag))
        assert.equal(p.shield, first.shield + last.shield)
        assert.equal(held[0].flag, first.flag)
        assert.equal(held[1].flag, last.flag)
      }
      for (const item of held) seen.add(item.flag)
      if (p.teamFlag) assert.ok(f.teamFlags.some((b) => b.owner === p.id && b.team === p.teamFlag))
      if (alive(p)) {
        const mod = match.catalog.flags[p.flag]?.motion,
          { r, h } = extents(mod)
        if ((mod?.phaseDash && p.boost) || p.zoned || drivesThrough(mod)) {
          assert.ok(
            Math.abs(p.x) <= match.map.size[0] * 0.5 - r + 0.002 &&
              Math.abs(p.z) <= match.map.size[1] * 0.5 - r + 0.002,
          )
          continue
        }
        checked++
        if (
          !hullClear(match.map, p, outline(p.yaw, extents(mod))) ||
          !clear(match.map, p, r - 0.015, h - 0.015)
        ) {
          throw new Error(JSON.stringify({ map, seed, tick: f.tick, pilot: p }))
        }
      }
    }
    for (const b of f.teamFlags) if (b.owner) assert.equal(match.player(b.owner)?.teamFlag, b.team)
    if (t % 17 === 0) {
      const packet = decode(deflateRawSync(encode(f), { level: 1 }))
      assert.equal(packet.op, 'frame')
      assert.equal(packet.frame.tick, f.tick)
      assert.equal(packet.frame.pilots.length, 24)
      assert.ok(
        packet.frame.pickups.every((item) => !('flag' in item)),
        'pickup leaked its type',
      )
      for (const shot of packet.frame.shots) {
        assert.ok(Number.isFinite(shot.x + shot.y + shot.z + shot.yaw + shot.pitch + shot.speed))
      }
      reads++
    }
    if (t % BROADCAST_EVERY === 0) match.drainEvents()
  }
  seconds += f.tick / HZ
  rounds += f.round
  console.log(map, '·', f.round, 'rounds entered ·', f.tick, 'ticks')
}
console.log('types', Array.from(seen).sort().join(' '))
console.log({ seed, maxShots, joins, rounds, seconds, flags: seen.size, reads, checked })
