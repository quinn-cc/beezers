import { mkdirSync, readFileSync, writeFileSync, openSync, closeSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { channels, type Policy } from '../../src/server/policy.js'
import { policies } from '../../src/server/network.js'
import { approaches, crossing, catalog, demonstration, duel, heldOut, run, seedFor } from './episodes.js'
import { arg, integer, parallel, shard, workers } from './workers.js'

const dir = arg('out')
if (!dir) throw Error('Specify --out <new directory>')
const banks = integer('banks', 0)
const drills = integer('drills', 0)
const matches = integer('matches', 120),
  duels = integer('duels', 4000),
  seconds = integer('seconds', 100, 1, 300)
const start = integer('start', 1000000),
  path = arg('model')
const model = path ? readFileSync(path) : null
const actions = ['drive', 'turn', 'fire', 'jump']
const stem = (id: number) => join(dir, 'part-' + id)
const stride = channels.length + actions.length

if (shard < 0) {
  const begin = performance.now()
  // Never mix new and stale shards, even if an earlier run was interrupted.
  mkdirSync(dir)
  await parallel()
  const pieces = Array.from({ length: workers }, (_, i) =>
    JSON.parse(readFileSync(stem(i) + '.json', 'utf-8')),
  )
  const sum = (k: string) => pieces.reduce((a, b) => a + b[k], 0)
  const info = {
    version: 1,
    revision: catalog.revision,
    channels,
    actions,
    workers,
    start,
    end: start + matches + duels + banks + drills,
    duels,
    banks,
    drills,
    matches,
    banking: sum('banking'),
    bankThreat: sum('bankThreat'),
    bankFire: sum('bankFire'),
    gateThreat: sum('gateThreat'),
    lowGravity: sum('lowGravity'),
    highGravity: sum('highGravity'),
    recognizedGravity: sum('recognizedGravity'),
    seconds,
    heldOut,
    student: model ? createHash('sha256').update(model).digest('hex') : null,
    rows: sum('rows'),
    fire: sum('fire'),
    jump: sum('jump'),
    recognized: sum('recognized'),
    airborne: sum('airborne'),
    ticks: sum('ticks'),
  }
  writeFileSync(join(dir, 'index.json'), JSON.stringify(info, null, 2) + '\n')
  console.log(
    dir,
    info.rows,
    'frames',
    info.fire,
    'fire',
    info.jump,
    'jump',
    info.recognized,
    'identified',
    info.airborne,
    'vertical motion',
    info.ticks,
    'ticks',
    Math.round((performance.now() - begin) / 1000) + 's',
  )
} else {
  const learner = model ? policies(JSON.parse(model.toString())) : undefined
  const fd = openSync(stem(shard) + '.f32', 'wx')
  const buffer = new Float32Array(stride * 2048)
  let off = 0
  const bank = channels.indexOf('bankAim'),
    returning = channels.indexOf('returning'),
    gate = channels.indexOf('gateCrossing'),
    gravity = channels.indexOf('gravity'),
    otherGravity = channels.indexOf('identifiedGravity')
  const summary = {
    banking: 0,
    bankThreat: 0,
    bankFire: 0,
    gateThreat: 0,
    lowGravity: 0,
    highGravity: 0,
    recognizedGravity: 0,
    rows: 0,
    fire: 0,
    jump: 0,
    recognized: 0,
    airborne: 0,
    ticks: 0,
  }
  const identified = channels.indexOf('identified'),
    rise = channels.indexOf('rise')
  function flush() {
    if (!off) return
    if (writeSync(fd, Buffer.from(buffer.buffer, 0, off * 4)) !== off * 4) throw Error('Short write')
    off = 0
  }
  const observe: NonNullable<Policy['observe']> = (input, label) => {
    if (
      input.length !== channels.length ||
      !input.every(Number.isFinite) ||
      !Number.isFinite(label.drive + label.turn)
    )
      throw Error('Invalid example')
    buffer.set(input, off)
    off += input.length
    buffer[off++] = label.drive
    buffer[off++] = label.turn
    buffer[off++] = Number(label.fire)
    buffer[off++] = Number(label.jump)
    if (off === buffer.length) flush()
    summary.rows++
    summary.banking += input[bank]
    summary.bankFire += Number(label.fire) * input[bank]
    summary.bankThreat += input[returning]
    summary.gateThreat += input[gate]
    summary.lowGravity += Number(input[gravity] < 0)
    summary.highGravity += Number(input[gravity] > 0)
    summary.recognizedGravity += Number(input[otherGravity] !== 0)
    summary.fire += Number(label.fire)
    summary.jump += Number(label.jump)
    summary.recognized += input[identified]
    summary.airborne += Number(Math.abs(input[rise]) > 0.1)
  }
  const totalDuels = duels + banks
  const scenarios = totalDuels + drills
  for (let i = shard; i < matches + scenarios; i += workers) {
    const id = start + i
    const drill = i - totalDuels
    const rehearsal = drill >= 0 && drill < drills
    const g =
      i < totalDuels
        ? duel(seedFor(id), i >= duels)
        : rehearsal
          ? crossing(
              seedFor(id),
              approaches[drill % approaches.length],
              id % 7 === 1 ? 'high' : id % 7 === 2 ? 'short' : false,
            ).g
          : demonstration(i - scenarios, id)
    // DAgger. Roll out the learner against a mixture of scripted and
    // learned rivals. Query the same expert on each learner's observation.
    for (const [j, p] of g.frame.pilots.entries()) {
      if (p.bot && (!learner || rehearsal || (j + i) % 3 !== 0))
        g.bots.setPolicy(p.id, { observe, act: learner?.(g.rules.mode).act })
    }
    summary.ticks += run(g, i < totalDuels ? 6 : rehearsal ? 1 : seconds)
  }
  flush()
  closeSync(fd)
  writeFileSync(stem(shard) + '.json', JSON.stringify(summary) + '\n')
  console.log('part', shard, summary.rows)
}
