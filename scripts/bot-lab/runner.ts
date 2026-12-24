import { angleTo, cast, clamp, dist, wrap } from '../../src/shared/geometry.js'
import type { Arena, XZ } from '../../src/shared/types.js'
import type { Observation } from '../../src/server/perception.js'
import type { Driver } from '../../src/server/sensors.js'
import trained from '../../training/bots/runner.json' with { type: 'json' }

// Only ordinary radio reports enter the strategic readout. No future result,
// map name, roster identity, private timers or simulation random seed.
export const runnerChannels = [
  'range',
  'heading',
  'closing',
  'height',
  'blocked',
  'speed',
  'armed',
  'protected',
  'support',
  'opposition',
  'defenders',
  'relay',
]
export function runnerInput(p: Driver, goal: XZ, view: Observation | undefined, arena: Arena) {
  const { map, catalog } = arena
  const heading = angleTo(p, goal)
  const range = dist(p, goal)
  const f = catalog.flags[p.flag]
  const dy = ('y' in goal && typeof goal.y === 'number' ? goal.y : 0) - p.y
  const blocked = cast(
    map,
    { x: p.x, y: p.y + 1.5, z: p.z },
    { x: goal.x, y: p.y + 1.5 + dy, z: goal.z },
    1.4,
  )
  let support = 0,
    opposition = 0,
    defenders = 0
  for (const c of view?.contacts ?? []) {
    if (dist(c, p) < 68) {
      if (c.friend) support++
      else opposition++
    }
    if (!c.friend && dist(c, goal) < 48) defenders++
  }
  return [
    Math.min(range / 200, 1),
    Math.abs(wrap(heading - p.yaw)) / Math.PI,
    clamp((p.vx * Math.sin(heading) - p.vz * Math.cos(heading)) / catalog.physics.speed, -1, 1),
    clamp(dy / 20, -1, 1),
    Number(!!blocked),
    clamp((f?.motion.speed ?? 1) - 1, -1, 1),
    Number(!!p.flag),
    Number(!!p.protected || !!p.shield),
    Math.min(support / 3, 1),
    Math.min(opposition / 3, 1),
    Math.min(defenders / 3, 1),
    Number(arena.rules.mode === 'relay'),
  ]
}

export interface RunnerWeights {
  channels: string[]
  hidden: number[][]
  readout: number[]
}

export function runnerPolicy(weights: RunnerWeights) {
  const { channels, hidden, readout } = weights
  if (
    channels.join('|') !== runnerChannels.join('|') ||
    !hidden.length ||
    hidden.length > 32 ||
    readout.length !== hidden.length + 1 ||
    hidden.some((row) => row.length !== channels.length + 1) ||
    ![...readout, ...hidden.flat()].every(Number.isFinite)
  )
    throw Error('Invalid runner model')
  return {
    predict(x: readonly number[]) {
      if (x.length !== channels.length) throw Error('Invalid runner features')
      let value = readout[hidden.length]
      for (let i = 0; i < hidden.length; i++) {
        const w = hidden[i]
        let sum = w[x.length]
        for (let j = 0; j < x.length; j++) sum += x[j] * w[j]
        value += readout[i] * Math.tanh(sum)
      }
      return 1 / (1 + Math.exp(-value))
    },
  }
}

export const neuralRunner = runnerPolicy(trained)
