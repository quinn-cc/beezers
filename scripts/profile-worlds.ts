// Deterministic 40-driver simulation and snapshot cost. Run locally with
// node --import tsx scripts/profile-worlds.ts. No sockets or external traffic.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { deflateRawSync } from 'node:zlib'
import { loadCatalog } from '../src/server/catalog.js'
import { loadLobby } from '../src/server/lobby.js'
import { Match } from '../src/server/match.js'
import type { Rules } from '../src/shared/content.js'
import { applyMods, compileMod, type ModPack } from '../src/shared/mods.js'
import { BROADCAST_EVERY, HZ, neutral } from '../src/shared/types.js'
import { validateRules } from '../src/shared/validate.js'
import { encode } from '../src/shared/wire.js'

const { catalog } = loadCatalog()
const lobby = loadLobby(catalog, 24)
const defaults = lobby.servers.get('WINDCT')!.rules
const featured = [...lobby.mods.values()]
  .filter(({ info }) => info.id === 'tremors' || info.id === 'mirage')
  .map(({ pack }) => pack)
assert.equal(featured.length, 2)
const pressure = compileMod({
  api: 1,
  id: 'pressure',
  name: 'Pressure',
  version: '1.0.0',
  author: 'Benchmark',
  description: 'Stress test of multiple simultaneous gameplay effects.',
  script: `
    function jump() {
      if (pilot.health > 0 && !pilot.grounded) { decoy(6, 1); surge(1, 1); mine(1); repair(1) }
    }
    function dash() {
      if (pilot.speed > 0) { decoy(6, 1); surge(1, 1); mine(1); repair(1) }
    }
    function land() { if (event.impact > 0) { decoy(6, 1); mine(1); repair(1) } }
  `,
}).pack
const rapid = {
  world: {
    gravity: 50,
    jump: 5,
    dashCooldown: 1,
    speed: 35,
    reverse: 0.8,
    acceleration: 150,
    turnAcceleration: 8,
    manualRestart: false,
    respawn: 1,
    health: 8,
    slots: 12,
    reload: 0.15,
    shotSpeed: 20,
    shotRange: 800,
  },
  flagSettings: {
    shield: { chassis: { shield: 4 } },
    wings: { motion: { jumps: 3 } },
    'high-speed': { motion: { speed: 2 } },
  },
}
const mirage = { boost: true, lifetime: 6, recharge: 1 }
const tremors = { radius: 24, recharge: 1 }
const cases: [string, ModPack[], Partial<Rules>][] = [
  ['stock', [], {}],
  ['featured', featured, { modSettings: { mirage, tremors } }],
  ['rapid', [], rapid],
  [
    'extreme',
    [...featured, pressure],
    {
      ...rapid,
      modSettings: { mirage, tremors: { ...tremors, impact: 5 } },
    },
  ],
]
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length
const seconds = 20
const warmup = 4 * HZ
for (const [name, packs, changes] of cases) {
  const base = applyMods(catalog, packs)
  const rules = validateRules(base, { ...defaults, ...changes })
  const match = new Match(base, rules, 123456)
  const frame = match.frame
  const digest = createHash('sha256')
  const ticks: number[] = [],
    wire: number[] = []
  let bytes = 0,
    peakShots = 0,
    peakDecoys = 0
  for (let i = 0; i < 40; i++) match.add('p' + i, 'Pilot ' + i, rules.teams[i % 4], 'comet')
  assert.equal(frame.pilots.length, 40)
  for (let i = 0; i < seconds * HZ + warmup; i++) {
    const start = performance.now()
    for (let j = 0; j < frame.pilots.length; j++) {
      const p = frame.pilots[j]
      match.input(p.id, {
        op: 'input',
        seq: i + 1,
        ...neutral(),
        drive: (i + j * 17) % 414 > 36 ? 1 : -0.67,
        turn: Math.sin(i * 0.014 + j) * 0.83,
        jump: (i + j) % 5 === 0,
        dash: (i + j) % 23 === 0,
        fire: true,
        drop: (i + j * 19) % 301 === 0,
        identify: !p.hp,
      })
    }
    match.advance()
    if (frame.tick % BROADCAST_EVERY === 0) {
      const simulated = performance.now()
      const packet = deflateRawSync(encode(frame), { level: 1 })
      const done = performance.now()
      // A matching digest checks every transmitted snapshot across two runs.
      digest.update(packet)
      match.drainEvents()
      if (i < warmup) continue
      ticks.push(done - start)
      wire.push(done - simulated)
      bytes += packet.length
    } else if (i >= warmup) ticks.push(performance.now() - start)
    if (i >= warmup) {
      peakShots = Math.max(peakShots, frame.shots.length)
      peakDecoys = Math.max(peakDecoys, frame.echoes.length)
    }
  }
  ticks.sort((a, b) => a - b)
  const percentile = (q: number) => ticks[Math.floor(ticks.length * q)]
  console.log(
    JSON.stringify(
      {
        name,
        seconds,
        peakShots,
        peakDecoys,
        meanMs: mean(ticks),
        p95Ms: percentile(0.95),
        p99Ms: percentile(0.99),
        overBudget: ticks.filter((ms) => ms > 1000 / HZ).length,
        meanSnapshotMs: mean(wire),
        driverKiBps: bytes / seconds / 1024,
        roomMbps: (bytes * 8 * frame.pilots.length) / seconds / 1e6,
        snapshotHash: digest.digest('hex'),
      },
      (_, value) => (typeof value === 'number' ? Number(value.toFixed(3)) : value),
    ),
  )
}
