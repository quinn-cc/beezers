import { readFileSync, readdirSync } from 'node:fs'
import { blockSchema, flagSchema } from '../src/shared/content.js'
import { loadCatalog } from '../src/server/catalog.js'
import { Match } from '../src/server/match.js'
import type { Layout, Rules } from '../src/shared/content.js'
import { initialMotion } from '../src/shared/motion.js'
import { neutral, pos, type Commands, type Pilot } from '../src/shared/types.js'

export const { catalog } = loadCatalog()
// Penalty blueprints remain regression fixtures for pack authors. They never
// appear in the playable catalog, including rooms configured with "all".
const penalties = readdirSync('tests/fixtures/penalties').map((file) =>
  flagSchema.parse(JSON.parse(readFileSync('tests/fixtures/penalties/' + file, 'utf8'))),
)
const fixtures = Object.fromEntries(penalties.map((f) => [f.id, f]))
const empty: Layout = {
  ...catalog.maps.windward,
  respawnSpread: 0,
  blocks: [],
  gates: [],
  pads: [],
  pickups: [],
  bases: [
    [0, 60],
    [0, -60],
  ],
}
// A real reflector behind the second pilot for laser return tests.
export const backstop = {
  blocks: [blockSchema.parse({ at: [0, -45], size: [16, 1], height: 8, reflect: true })],
}
export function game(rules: Partial<Rules> = {}, layout: Partial<Layout> = {}) {
  const map = Object.keys(layout).length ? { ...empty, ...layout } : empty
  const g = new Match(
    {
      ...catalog,
      physics: { ...catalog.physics },
      flags: { ...catalog.flags, ...fixtures },
      maps: { ...catalog.maps, windward: map },
    },
    { ...catalog.defaults, flags: 'all', randomSpawn: false, fill: 0, teams: ['kites', 'rays'], ...rules },
    73,
  )
  const a = g.add('a', 'April', 'kites', 'comet')
  const b = g.add('b', 'Brook', 'rays', 'bubble')
  g.frame.stage = 'play'
  g.frame.remaining = 300
  a.protected = b.protected = 0
  place(a, 0, 12)
  place(b, 0, -12, Math.PI)
  g.drainEvents()
  return { g, a, b }
}
export function place(p: Pilot, x: number, z: number, yaw = 0, y = 0) {
  Object.assign(p, initialMotion(pos(x, z, y), yaw))
}
export function equip(g: Match, p: Pilot, id: string) {
  g.flags.equip(p, g.catalog.flags[id])
}
export function step(g: Match, n: number, p?: Pilot, input: Partial<Commands> = {}) {
  for (let i = 0; i < n; i++) {
    if (p) g.input(p.id, { op: 'input', seq: g.frame.tick + 1, ...neutral(), ...input })
    g.advance()
  }
}
