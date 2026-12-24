// Collect decisions from 4v4 self-play. Only this offline harness labels
// examples from later events. Neither team receives those labels.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HZ } from '../../src/shared/types.js'
import { randomSeed } from '../../src/shared/geometry.js'
import { runnerChannels, runnerInput, runnerPolicy, type RunnerWeights } from './runner.js'
import { courseMatch, heldOut, maps, run, seedFor } from './episodes.js'
import { arg, integer, parallel, shard, workers } from './workers.js'

const root = arg('out')
if (!root) throw Error('Specify --out <new directory>')
const start = integer('start', 56200000)
const rounds = integer('rounds', 32, 4, 1000)
const seconds = integer('seconds', 80, 30, 300)
const courses = maps.filter((m) => m !== heldOut)
const games = rounds * courses.length * 2
const file = (i: number) => join(root, 'batch-' + i + '.json')
interface Example {
  x: number[]
  y: number
  game: number
}

function collect(i: number) {
  const seed = seedFor(start + i)
  const random = randomSeed(seed)
  const match = courseMatch(
    courses[i % courses.length],
    Math.floor(i / courses.length) % 2 ? 'relay' : 'capture',
    seed,
    8,
    true,
    'neural',
  )
  const rows: (Example & { tick: number; objective: string; name: string; done: boolean })[] = []
  for (const team of match.rules.teams) {
    let next = 0
    match.bots.setRunnerPolicy(team, {
      // Perturb similar bids with a private lab RNG. Never redraw the
      // match RNG or use the target driver's future action as an input.
      predict: () => random() * 0.85,
      observe(name, objective, ...bid) {
        const tick = match.frame.tick
        if (tick < next) return
        next = tick + HZ
        rows.push({ game: i, tick, name, x: runnerInput(...bid), objective, y: 0, done: false })
      },
    })
  }
  run(match, seconds, () => {
    for (const e of match.frame.events) {
      if (e.kind !== 'take' && e.kind !== 'score' && e.kind !== 'blast' && e.kind !== 'drop') continue
      const name = match.player(e.who)?.name
      for (let n = rows.length - 1; n >= 0; n--) {
        const r = rows[n],
          dt = match.frame.tick - r.tick
        if (dt > 20 * HZ) break
        if (r.done || r.name !== name) continue
        if (e.kind === 'take' && e.team === r.objective && dt <= 9 * HZ) r.y = 0.75
        if (e.kind === 'score' && r.y) r.y = 1
        if (e.kind === 'blast' || e.kind === 'score' || (e.kind === 'drop' && r.y)) r.done = true
      }
    }
  })
  return rows.filter((r) => r.tick + 20 * HZ <= match.frame.tick).map(({ game, x, y }) => ({ game, x, y }))
}

function fit(rows: Example[]) {
  // Keep entire rounds together. Validation has all development maps
  // and both modes, and shares no match or seed with the fit samples.
  const validation = (r: Example) => Math.floor(r.game / (courses.length * 2)) % 5 === 0
  const train = rows.filter((r) => !validation(r)),
    check = rows.filter(validation)
  if (!train.length || !check.length) throw Error('Incomplete runner data')
  const random = randomSeed(3941782)
  const weights = (n: number) => Array.from({ length: n + 1 }, () => random() * 0.45 - 0.225)
  const hidden = Array.from({ length: 8 }, () => weights(runnerChannels.length))
  const output = weights(hidden.length)
  const model: RunnerWeights = { channels: runnerChannels, hidden, readout: output }
  const net = runnerPolicy(model)
  const mean = train.reduce((sum, r) => sum + r.y, 0) / train.length
  const error = (predict: (x: number[]) => number) =>
    check.reduce((sum, r) => sum + (predict(r.x) - r.y) ** 2, 0) / check.length
  const constant = error(() => mean)
  const z = new Float64Array(hidden.length)
  let best = Infinity,
    epoch = 0
  for (let pass = 1; pass <= 25; pass++) {
    const rate = 0.018 / (1 + pass * 0.4)
    for (let n = train.length - 1; n >= 0; n--) {
      const i = Math.floor((n + 1) * random())
      const row = train[i]
      const { x, y } = row
      train[i] = train[n]
      train[n] = row
      let raw = output[hidden.length]
      for (let k = 0; k < hidden.length; k++) {
        const w = hidden[k]
        let v = w[x.length]
        for (let j = 0; j < x.length; j++) v += x[j] * w[j]
        z[k] = Math.tanh(v)
        raw += output[k] * z[k]
      }
      const step = rate * (y - 1 / (1 + Math.exp(-raw)))
      for (let k = 0; k < hidden.length; k++) {
        const w = hidden[k]
        const delta = step * output[k] * (1 - z[k] * z[k])
        for (let j = 0; j < x.length; j++) w[j] += delta * x[j]
        w[x.length] += delta
        output[k] += step * z[k]
      }
      output[hidden.length] += step
    }
    const loss = error(net.predict)
    if (loss < best) {
      best = loss
      epoch = pass
      writeFileSync(
        join(root, 'runner.json'),
        JSON.stringify(model, (_, v) => (typeof v === 'number' ? +v.toFixed(8) : v), 2) + '\n',
      )
    }
  }
  return {
    games,
    start,
    seconds,
    rounds,
    workers,
    heldOut,
    trainingRows: train.length,
    validationRows: check.length,
    mean,
    constant,
    mse: best,
    epoch,
  }
}

if (shard < 0) {
  mkdirSync(root)
  await parallel()
  const data: Example[] = Array.from({ length: workers }, (_, i) =>
    JSON.parse(readFileSync(file(i), 'utf8')),
  ).flat()
  const report = fit(data)
  writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(report)
} else {
  const rows: Example[] = []
  for (let i = Math.floor((shard * games) / workers); i < Math.floor(((shard + 1) * games) / workers); i++)
    rows.push(...collect(i))
  writeFileSync(file(shard), JSON.stringify(rows))
}
