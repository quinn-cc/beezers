import { channels, type Choice } from './policy.js'
import { clamp } from '../shared/geometry.js'

import type { Mode } from '../shared/content.js'
interface Layer {
  bias: readonly number[]
  weight: readonly number[]
}
export interface Parameters {
  version: number
  channels: readonly string[]
  layers: readonly Layer[]
  elimination?: Layer
  thresholds: readonly number[]
}

// One CPU-forward pass per decision, never per render frame. Buffers are
// reused synchronously. Matrix rows follow torch.nn.Linear, activation ReLU.
export function network(params: Parameters, mode: Mode = 'capture') {
  if (params.version !== 1 || params.channels.join() !== channels.join())
    throw Error('Unknown bot feature schema')
  let width: number = channels.length
  const useDuel = mode === 'solo' || mode === 'skirmish'
  const layers = params.layers.map((layer, i) => {
    const { bias, weight } =
      useDuel && params.elimination && i === params.layers.length - 1 ? params.elimination : layer
    if (
      bias.length < 1 ||
      bias.length > 256 ||
      weight.length !== width * bias.length ||
      !weight.every(Number.isFinite) ||
      !bias.every(Number.isFinite)
    )
      throw Error('Malformed bot weights')
    width = bias.length
    return { w: Float32Array.from(weight), b: Float32Array.from(bias), out: new Float32Array(width) }
  })
  const thresholds = params.thresholds
  if (width !== 4 || layers.length > 6 || thresholds.length !== 2 || !thresholds.every(Number.isFinite))
    throw Error('Invalid bot output')
  function forward(input: Float32Array) {
    if (input.length !== channels.length) throw Error('Invalid observation')
    let source = input
    for (let n = 0; n < layers.length; n++) {
      const { w, b, out } = layers[n]
      let k = 0
      for (let i = 0; i < b.length; i++) {
        let x = b[i]
        for (let j = 0; j < source.length; j++) x += w[k++] * source[j]
        out[i] = n === layers.length - 1 ? x : Math.max(0, x)
      }
      source = out
    }
    return source
  }
  function act(input: Float32Array): Choice {
    const y = forward(input)
    return {
      drive: clamp(y[0], -0.5, 1),
      turn: clamp(y[1], -1, 1),
      fire: y[2] >= thresholds[0],
      jump: y[3] >= thresholds[1],
    }
  }
  return { act, forward }
}

// Only the output layer differs. Compile once outside the game loop.
// The host selects by public scoring rules. Nothing else crosses this boundary.
export function policies(params: Parameters) {
  const objective = network(params)
  const duel = params.elimination ? network(params, 'skirmish') : objective
  return (mode: Mode) => (mode === 'solo' || mode === 'skirmish' ? duel : objective)
}
