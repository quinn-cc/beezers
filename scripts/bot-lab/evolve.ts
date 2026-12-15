// Offline, score-only refinement of a cloned policy. Every plus/minus pair
// replays the same seeds, opponents and seats. Game rules stay in Match.
import { fork, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { network, type Parameters } from '../../src/server/network.js'
import { clamp, randomSeed, TAU } from '../../src/shared/geometry.js'
import { duel, run, seedFor } from './episodes.js'
import { arg, integer, shard, workers } from './workers.js'

const out = arg('out'),
  model = arg('model')
if (!out || !model) throw Error('Supply --model <policy.json> and --out <new directory>')
const start = integer('start', 5000000)
const steps = integer('steps', 50, 1, 500)
const pairs = integer('pairs', 24, 2, 200)
const samples = integer('samples', 64, 4, 5000)
const seed = integer('seed', 9181)
const bankPercent = integer('bank-percent', 0, 0, 100)
const file = readFileSync(model)
const initial: Parameters = JSON.parse(file.toString())
if (initial.elimination) throw Error('Train from a single output layer before combining modes')
const reference = network(initial)
const last = initial.layers.at(-1)!
const weights = last.weight.length
const size = weights + 4
// Output-dependent units for two analog controls and two logits.
const scale = Array.from({ length: size }, (_, i) => {
  const offset = i >= weights
  const row = offset ? i - weights : Math.floor((4 * i) / weights)
  return [0.18, 0.05, 4, 2.2][row] * (offset ? 0.3 : 1 / 25)
})
function params(delta: number[]): Parameters {
  const weight = last.weight.map((x, i) => x + delta[i] * scale[i])
  const bias = last.bias.map((x, i) => x + delta[weights + i] * scale[weights + i])
  return { ...initial, layers: [...initial.layers.slice(0, -1), { weight, bias }] }
}
interface Batch {
  generation: number
  center: number[]
  sigma: number
}
interface Result {
  index: number
  plus: number
  minus: number
}
function noise(index: number) {
  const rnd = randomSeed(seedFor(seed + index))
  return scale.map(() => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(TAU * rnd()))
}
function games(delta: number[], first: number) {
  const bot = network(params(delta))
  let score = 0
  for (let k = 0; k < samples; k++) {
    // Keep both seat parity and opponent mix within each course block.
    const g = duel(seedFor(first + k), k < Math.round((samples * bankPercent) / 400) * 4)
    const us = g.frame.pilots[k % 2],
      them = g.frame.pilots[1 - (k % 2)]
    g.bots.setPolicy(us.id, bot)
    // Alternate the original scripted teacher with the frozen student.
    if (k % 4 >= 2) g.bots.setPolicy(them.id, reference)
    run(g, 7)
    score += Math.sign(g.frame.scores[us.team] - g.frame.scores[them.team])
  }
  return score / samples
}
function measure({ generation, center, sigma }: Batch) {
  const results: Result[] = []
  for (let j = shard; j < pairs; j += workers) {
    const index = generation * pairs + j
    const eps = noise(index)
    const play = (sign: number) =>
      games(
        center.map((v, i) => v + sign * sigma * eps[i]),
        start + index * samples,
      )
    results.push({ index, plus: play(1), minus: play(-1) })
  }
  return results
}

async function dispatch(proc: ChildProcess, batch: Batch) {
  const response = once(proc, 'message')
  proc.send(batch)
  const [rows] = await response
  return rows as Result[]
}
async function optimize() {
  mkdirSync(out)
  const config = {
    start,
    steps,
    pairs,
    samples,
    seed,
    bankPercent,
    source: createHash('sha256').update(file).digest('hex'),
  }
  const children = Array.from({ length: Math.min(workers, pairs) }, (_, i) =>
    fork(process.argv[1], [...process.argv.slice(2), '--shard', String(i)], {
      execArgv: ['--import', 'tsx'],
    }),
  )
  const zero = () => scale.map(() => 0)
  const center = zero(),
    m = zero(),
    v = zero()
  const trace = []
  const started = performance.now()
  let stopped = false
  // A child can exit before sending a result, including during start-up.
  const failed = Promise.race(
    children.map(async (child, i) => {
      const [code] = await once(child, 'exit')
      if (!stopped) throw Error('Worker ' + i + ' exited with ' + code)
      return [] as Result[][]
    }),
  )
  try {
    for (let t = 1; t <= steps; t++) {
      const sigma = 1 - (0.48 * (t - 1)) / steps
      const lr = 0.11 * (1 - (0.7 * (t - 1)) / steps)
      const batch = { generation: t - 1, center, sigma }
      const results = (await Promise.race([failed, Promise.all(children.map((c) => dispatch(c, batch)))]))
        .flat()
        .sort((a, b) => a.index - b.index)
      if (results.length !== pairs) throw Error('Incomplete generation')
      const gradient = zero()
      let margin = 0,
        sensitivity = 0
      for (const { index, plus, minus } of results) {
        const eps = noise(index)
        for (let i = 0; i < size; i++) gradient[i] += ((plus - minus) * eps[i]) / (2 * pairs * sigma)
        margin += (plus + minus) / (2 * pairs)
        sensitivity += Math.abs(plus - minus) / pairs
      }
      // Adam in normalized parameter space with a bounded trust region.
      for (let i = 0; i < size; i++) {
        m[i] = 0.9 * m[i] + 0.1 * gradient[i]
        v[i] = 0.99 * v[i] + 0.01 * gradient[i] ** 2
        const step = m[i] / (1 - 0.9 ** t) / (Math.sqrt(v[i] / (1 - 0.99 ** t)) + 1e-6)
        center[i] = clamp(center[i] + lr * (step - 0.04 * center[i]), -1.8, 1.8)
      }
      trace.push({ generation: t, sigma, lr, margin, sensitivity })
      console.log(
        t,
        'perturbed margin',
        margin.toFixed(4),
        'sensitivity',
        sensitivity.toFixed(4),
        Math.round((performance.now() - started) / 1000) + 's',
      )
      if (t % 10 === 0 || t === steps) {
        const dest = join(out, 'step' + t)
        mkdirSync(dest)
        writeFileSync(join(dest, 'policy.json'), JSON.stringify(params(center)) + '\n')
        writeFileSync(join(out, 'report.json'), JSON.stringify({ config, trace }, null, 2) + '\n')
      }
    }
  } finally {
    stopped = true
    for (const child of children) child.kill()
  }
}
if (shard >= 0) process.on('message', (batch: Batch) => process.send!(measure(batch)))
else await optimize()
