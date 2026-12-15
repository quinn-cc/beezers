// Paired defensive probes. Score outcomes in the same match engine as play,
// including the cost of jumping into an otherwise harmless high shot.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HZ, neutral } from '../../src/shared/types.js'
import { approaches, catalog, crossing, seedFor } from './episodes.js'
import { players } from './players.js'
import { arg, integer, parallel, shard, workers } from './workers.js'

const out = arg('out')
if (!out) throw Error('Specify --out <new directory>')
const start = integer('start', 9000000)
const count = integer('count', 100, 1)
const cases = ['hit', 'short', 'high'] as const
const names = [arg('candidate', 'ace'), arg('opponent', 'ace')]
const { drivers, attach } = await players(names, arg('previous'), process.argv.includes('--blind-trails'))
const stem = (i: number) => join(out, 'part-' + i + '.json')

function exercise(
  seed: number,
  kind: (typeof approaches)[number],
  variant: (typeof cases)[number],
  driver: number,
) {
  const { g, a } = crossing(seed, kind, variant === 'hit' ? false : variant)
  let decisions = 0,
    jumped = false
  if (driver < 0) g.bots.think = neutral
  else
    attach(g)(a.id, driver, () => {
      decisions++
    })
  for (let tick = 0; tick < 1.5 * HZ && g.frame.stage === 'play' && a.hp > 0; tick++) {
    g.advance()
    if (g.frame.events.some((e) => e.kind === 'launch' && e.who === a.id)) jumped = true
    g.drainEvents()
  }
  return { hit: a.hp <= 0 || a.losses > 0, jumped, decisions }
}
function probe(index: number) {
  const seed = seedFor(start + index)
  const kind = approaches[index % approaches.length]
  return cases.map((variant) => {
    const idle = exercise(seed, kind, variant, -1)
    if (idle.hit !== (variant === 'hit') || idle.jumped)
      throw Error(`Invalid control ` + JSON.stringify({ seed, kind, variant, idle }))
    const l = exercise(seed, kind, variant, 0)
    const r = exercise(seed, kind, variant, 1)
    return { seed, kind, variant, l, r }
  })
}
type Row = ReturnType<typeof probe>[number]
function totals(rows: Row[]) {
  function scores(side: 'l' | 'r') {
    let hits = 0,
      jumps = 0,
      decisions = 0
    for (const row of rows) {
      hits += +row[side].hit
      jumps += +row[side].jumped
      decisions += row[side].decisions
    }
    return { hits, jumps, decisions }
  }
  return {
    trials: rows.length,
    candidate: scores('l'),
    opponent: scores('r'),
    saved: rows.filter((r) => !r.l.hit && r.r.hit).length,
    lost: rows.filter((r) => r.l.hit && !r.r.hit).length,
  }
}
if (shard < 0) {
  mkdirSync(out)
  await parallel()
  const rows: Row[] = Array.from({ length: workers }, (_, i) =>
    JSON.parse(readFileSync(stem(i), 'utf8')),
  ).flat()
  if (rows.length !== count * approaches.length * cases.length) throw Error('Missing trials')
  const positive = rows.filter((r) => r.variant === 'hit')
  const report = {
    candidate: drivers[0].name,
    opponent: drivers[1].name,
    revision: catalog.revision,
    start,
    end: start + count * approaches.length,
    threats: totals(positive),
    harmless: totals(rows.filter((r) => r.variant !== 'hit')),
    routes: Object.fromEntries(approaches.map((k) => [k, totals(positive.filter((r) => r.kind === k))])),
  }
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  console.log('Threats', JSON.stringify(report.threats))
  console.log('Controls', JSON.stringify(report.harmless))
} else {
  const results: Row[] = []
  for (let i = shard; i < count * approaches.length; i += workers) results.push(...probe(i))
  writeFileSync(stem(shard), JSON.stringify(results) + '\n')
}
