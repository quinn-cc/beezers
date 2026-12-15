// Closed-loop accuracy trials. Give the driver a single available slot and
// a target controlled only by a fixed input sequence. All movement, aiming,
// occlusion, bounces and scoring use normal host ticks.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Match } from '../../src/server/match.js'
import { blockSchema, type Catalog } from '../../src/shared/content.js'
import { angleTo, randomSeed } from '../../src/shared/geometry.js'
import { initialMotion } from '../../src/shared/motion.js'
import { HZ, neutral } from '../../src/shared/types.js'
import { school, seedFor } from './episodes.js'
import { players } from './players.js'
import { arg, integer, parallel, shard, workers } from './workers.js'

const out = arg('out')
if (!out) throw Error('Specify --out <new directory>')
const start = integer('start', 9500000),
  count = integer('count', 100, 1)
const { drivers, attach } = await players([arg('candidate', 'ace'), arg('opponent', 'ace')], arg('previous'))
const stem = (i: number) => join(out, 'part-' + i + '.json')
const cases = ['still', 'cross', 'landing', 'screen', 'movingScreen'] as const
const banked: Catalog = {
  ...school,
  maps: {
    school: {
      ...school.maps.school,
      blocks: [
        blockSchema.parse({ at: [0, 0], size: [17, 3], height: 12 }),
        ...[-21, 21].map((x) => blockSchema.parse({ at: [x, 0], size: [2, 134], height: 12 })),
      ],
    },
  },
}

function exercise(index: number, side: number) {
  const seed = seedFor(start + index),
    rnd = randomSeed(seed)
  const kind = cases[index % cases.length]
  const bank = kind === 'screen' || kind === 'movingScreen'
  const level = bank ? banked : school
  const teams = level.defaults.teams.slice(0, 2)
  const g = new Match(
    level,
    {
      ...level.defaults,
      map: 'school',
      teams,
      mode: 'skirmish',
      fill: 2,
      difficulty: 'ace',
      goal: 1,
      jump: true,
      ricochet: true,
    },
    seed,
  )
  g.fill()
  const [a, b] = g.frame.pilots
  const left = rnd() < 0.5 ? -1 : 1
  const distance = bank ? 57 + 12 * rnd() : 42 + 88 * rnd()
  const from = { x: 0, y: 0, z: distance / 2 },
    to = { x: bank ? rnd() * 4 - 2 : rnd() * 16 - 8, y: 0, z: -distance / 2 }
  Object.assign(a, initialMotion(from, angleTo(from, to) + (rnd() - 0.5) * 0.55))
  Object.assign(b, initialMotion(to, (left * Math.PI) / 2))
  a.protected = b.protected = 0
  a.slots.fill(9, 1)
  g.frame.stage = 'play'
  g.frame.remaining = 5
  g.drainEvents()
  const drive =
    kind === 'still' || kind === 'screen'
      ? 0
      : kind === 'movingScreen'
        ? 0.09 + 0.13 * rnd()
        : 0.25 + 0.75 * rnd()
  if (kind === 'landing') {
    // Begin partway down an ordinary jump so the landing is reachable
    // inside the one-slot time limit. Vary the remaining airtime.
    const t = 0.35 + 1.38 * rnd(),
      gravity = g.map.gravity
    b.y = g.catalog.physics.jump * t - 0.5 * gravity * t * t
    b.vy = gravity * t - g.catalog.physics.jump
    b.grounded = false
    b.vx = left * drive * g.catalog.physics.speed
  }
  attach(g)(a.id, side, undefined)
  const current = g.bots.think.bind(g.bots)
  g.bots.think = (p) => (p === b ? { ...neutral(), drive } : current(p))
  let fire = 0,
    bounced = false
  for (let i = 0; i < 3.4 * HZ && g.frame.stage === 'play'; i++) {
    g.advance()
    for (const e of g.frame.events) {
      if (e.kind === 'fire' && e.who === a.id) {
        if (fire || e.info) throw Error('Invalid probe')
        fire = g.frame.tick
      }
      if (e.kind === 'bounce' && e.who === a.id) bounced = true
    }
    g.drainEvents()
    if (fire && !g.frame.shots.length) break
  }
  return { fire, bounced, hit: a.kills > 0, own: a.losses > 0 }
}
function trial(index: number) {
  return {
    seed: seedFor(start + index),
    kind: cases[index % cases.length],
    l: exercise(index, 0),
    r: exercise(index, 1),
  }
}
type Row = ReturnType<typeof trial>
function totals(rows: Row[]) {
  function scores(side: 'l' | 'r') {
    let hits = 0,
      fired = 0,
      banks = 0,
      returns = 0,
      ticks = 0
    for (const row of rows) {
      const e = row[side]
      if (e.fire) {
        fired++
        ticks += e.fire
      }
      if (e.hit) {
        hits++
        if (e.bounced) banks++
      }
      if (e.own) returns++
    }
    return { hits, fired, banks, returns, meanRelease: fired ? ticks / fired / HZ : null }
  }
  return { trials: rows.length, candidate: scores('l'), opponent: scores('r') }
}
if (shard < 0) {
  mkdirSync(out)
  await parallel()
  const rows: Row[] = Array.from({ length: workers }, (_, i) =>
    JSON.parse(readFileSync(stem(i), 'utf8')),
  ).flat()
  if (rows.length !== count * cases.length) throw Error('Missing results')
  const report = {
    candidate: drivers[0].name,
    opponent: drivers[1].name,
    revision: school.revision,
    start,
    end: start + rows.length,
    all: totals(rows),
    routes: Object.fromEntries(cases.map((k) => [k, totals(rows.filter((r) => r.kind === k))])),
  }
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  console.log('Single shot', JSON.stringify(report.all))
} else {
  const results: Row[] = []
  for (let i = shard; i < count * cases.length; i += workers) results.push(trial(i))
  writeFileSync(stem(shard), JSON.stringify(results) + '\n')
}
