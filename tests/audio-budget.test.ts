import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BuildingBus, directVoices, reflectedVoices, voicePriority } from '../src/client/acoustics.js'
import { type Playback, worldCue } from '../src/client/cues.js'
import { pendingEventLimit, trimEvents } from '../src/client/prediction.js'
import { Sound } from '../src/client/sound.js'
import type { GameEvent } from '../src/shared/types.js'
import { game } from './fixture.js'

test('two complete broadcasts survive a skipped render and overload retains nearby and local events in order', () => {
  const { a, b, g } = game()
  const fire: GameEvent = { kind: 'fire', who: b.id, x: 90, y: 0, z: a.z }
  const remote = (count: number) => Array.from({ length: count }, (_, i) => ({ ...fire, shot: i }))
  const important = [
    { ...fire, who: a.id },
    { ...fire, x: a.x + 1 },
    { ...fire, kind: 'score' as const },
  ]
  const events = [...important, ...remote(512 - important.length)]
  const original = [...events]
  trimEvents(events, g.frame, a.id)
  assert.deepEqual(events, original)
  const newest = remote(256)
  events.push(...newest)
  trimEvents(events, g.frame, a.id)
  assert.equal(events.length, pendingEventLimit)
  assert.deepEqual(events.slice(0, 3), important)
  assert.equal(events.at(-1), newest.at(-1))
})

test('proximity is separate from clip level, obstruction and the choice of audio mode', () => {
  const { a, b, g } = game()
  const rank = (p: Playback) => voicePriority(p.space, p.volume, p.rays, p.distanceGain, p.cue)
  for (const traced of [true, false]) {
    const far = worldCue({ kind: 'blast', who: b.id, x: 88, z: a.z, y: 0 }, a, b, g, traced)!
    const near = worldCue({ kind: 'spark', who: b.id, x: 3, z: a.z, y: 1 }, a, b, g, traced)!
    const quiet = { ...near, volume: 0.015 }
    assert.ok(quiet.volume < far.volume)
    assert.ok(rank(quiet) > rank(far))
    if (quiet.rays) {
      quiet.rays[0].gain = 0.1
      assert.ok(rank(quiet) > rank(far))
    }
    assert.equal(quiet.volume, 0.015)
    assert.ok(voicePriority(-1, 0.4, undefined, 1, 'fire') > rank(near))
    assert.ok(voicePriority(-1, 0.8, undefined, 1, 'lock') > voicePriority(-1, 1, undefined, 1, 'fire'))
  }
})

// A deterministic Web Audio graph. Record source admission and actual
// disconnections without asking for a sound device in CI.
class Node {
  gain = {
    value: 1,
    setTargetAtTime(value: number) {
      this.value = value
    },
  }
  playbackRate = { value: 1 }
  pan = { value: 0 }
  delayTime = { value: 0 }
  frequency = { value: 0 }
  Q = { value: 0 }
  started = -1
  stopped = false
  onended?: () => void
  ended?: () => void
  connections = new Set<Node>()
  connect(node: Node) {
    this.connections.add(node)
    return node
  }
  disconnect(node?: Node) {
    if (node) assert.ok(this.connections.delete(node))
    else this.connections.clear()
  }
  start(at: number) {
    this.started = at
  }
  addEventListener(type: string, run: () => void) {
    assert.equal(type, 'ended')
    this.ended = run
  }
  stop() {
    this.stopped = true
    this.onended?.()
    this.ended?.()
  }
}

test('the Phantom Zone affects existing and new world sounds through one stereo path and leaves controls dry', () => {
  const filters: Node[] = [],
    delays: Node[] = [],
    controls: Node[] = []
  const add = (nodes: Node[]) => {
    const node = new Node()
    nodes.push(node)
    return node
  }
  const ctx = {
    currentTime: 2,
    createGain: () => new Node(),
    createBiquadFilter: () => add(filters),
    createDelay: () => add(delays),
    createOscillator: () => add(controls),
  } as unknown as AudioContext
  const master = new Node()
  const world = new BuildingBus(ctx, master as unknown as GainNode)
  const attach = (source: Node, space: number) => world.attach(source as unknown as AudioNode, space)
  const inside = new Node(),
    outside = new Node(),
    warning = new Node()
  const releaseInside = attach(inside, 3)
  world.listen(3)
  assert.equal(controls.length, 0)
  for (let i = 0; i < 90; i++) world.listen(0, true)
  const releaseOutside = attach(outside, 0)
  attach(warning, -1)
  assert.deepEqual(warning.connections, new Set([master]))
  assert.equal(controls.length, 2)
  assert.equal(delays.length, 1)
  assert.equal(filters.length, 2)
  const [wall, zone] = filters
  const [input] = wall.connections
  const [normal] = input.connections
  assert.ok(input.connections.has(zone))
  assert.ok(zone.frequency.value < wall.frequency.value)
  assert.ok(zone.connections.has(delays[0]))
  for (const source of [inside, outside]) {
    const [direct, muffled] = source.connections
    assert.ok(direct.connections.has(input) && muffled.connections.has(wall))
  }
  assert.equal(normal.gain.value, 0)
  world.listen(0)
  assert.equal(normal.gain.value, 1)
  assert.ok(controls.every((wave) => wave.stopped && !wave.connections.size))
  assert.ok(!zone.connections.size && !delays[0].connections.size && !input.connections.has(zone))
  releaseInside?.()
  releaseOutside?.()
})

test('Web Audio keeps a full burst, sheds echoes separately, and replaces distant sources first', (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { value: { hidden: false }, configurable: true })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous)
    else Reflect.deleteProperty(globalThis, 'document')
  })
  const sources: Node[] = [],
    delays: Node[] = []
  const node = () => new Node()
  const ctx = {
    state: 'running',
    sampleRate: 48000,
    currentTime: 2,
    createBufferSource() {
      const source = node()
      sources.push(source)
      return source
    },
    createDelay() {
      const delay = node()
      delays.push(delay)
      return delay
    },
    createGain: node,
    createStereoPanner: node,
    createBiquadFilter: node,
    createChannelMerger: node,
  } as unknown as AudioContext
  const out = ctx.createGain()
  const sound = new Sound()
  Object.assign(sound, {
    ctx,
    out,
    world: new BuildingBus(ctx, out),
    clips: { get: () => ({ duration: 1 }) },
  })
  const distant: Playback = {
    cue: 'fire',
    volume: 0.08,
    pan: 0,
    space: 0,
    rate: 1,
    distanceGain: 0.08,
    rays: [0, 1, 2, 2, 2].map((order, i) => ({
      order: order as 0 | 1 | 2,
      pan: 0.5,
      delay: 0.28 + i * 0.02,
      gain: i ? 0.16 / i : 1,
      metres: 96 + i * 7,
      cutoff: i ? 1400 : 0,
    })),
  }
  assert.ok(directVoices >= 256)
  for (let i = 0; i < directVoices; i++) sound.event(distant)
  assert.equal(sources.length, directVoices)
  assert.ok(sources.every((s) => !s.stopped && s.started === 2 + 0.28))
  const livePaths = () => delays.filter((d) => d.connections.size > 0).length / 2
  assert.equal(livePaths(), directVoices + reflectedVoices)
  // Scheduling carries the common travel time, the two delays carry
  // only the small interaural difference and each echo's extra flight.
  assert.ok(delays.every((d) => d.delayTime.value < 0.09))
  sound.event({ ...distant, volume: 0.04, distanceGain: 0.04 })
  assert.equal(sources.length, directVoices)
  sound.event({ ...distant, volume: 0.02, distanceGain: 0.6 })
  assert.equal(sources.length, directVoices + 1)
  assert.equal(sources[0].stopped, true)
  const close = sources.at(-1)!
  sound.warning(0)
  const warning = sources.at(-1)!
  for (let i = 0; i < directVoices; i++) sound.event({ ...distant, rays: undefined })
  assert.ok(!close.stopped && !warning.stopped)
  assert.equal(sources.filter((s) => !s.stopped).length, directVoices)
  assert.ok(livePaths() > 0 && livePaths() <= 5)
  sound.silence()
  assert.ok(sources.every((s) => s.stopped))
  assert.equal(livePaths(), 0)
})
