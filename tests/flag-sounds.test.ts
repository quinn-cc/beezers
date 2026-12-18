import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { worldCue } from '../src/client/cues.js'
import { FlagSounds, flagBuffer } from '../src/client/flag-sounds.js'
import { MAX_MOD_SOUNDS } from '../src/shared/mod-audio.js'
import { MAX_ROOM_MODS } from '../src/shared/mods.js'
import { cueIds } from '../src/shared/samples.js'
import type { GameEvent } from '../src/shared/types.js'
import { game } from './fixture.js'

const wav = readFileSync('examples/afterglow/sounds/prism.wav')
const sample = wav.toString('base64')

test('custom samples use the flag at launch and keep the normal cues and acoustic paths', () => {
  const { a, b, g } = game()
  const id = 'prism'
  const flag = (g.catalog.flags[id] = { ...g.catalog.flags.laser, id })
  const sounds = { fire: 'laser shot', pickup: 'catch', jump: 'lift', impact: 'burst' }
  b.flag = 'quick-turn'
  const event = (kind: GameEvent['kind'], info = id) => ({
    kind,
    info,
    who: b.id,
    x: 7,
    y: 1,
    z: -8,
    shot: 5,
  })
  for (const [kind, key] of [
    ['fire', 'fire'],
    ['launch', 'jump'],
    ['grab', 'pickup'],
    ['squall', 'pickup'],
    ['spark', 'impact'],
    ['wave', 'impact'],
  ] as const) {
    const e = event(kind)
    delete g.catalog.sounds
    const normal = worldCue(e, a, b, g)
    assert.ok(normal)
    g.catalog.sounds = { [id]: sounds }
    const mod = worldCue(e, a, b, g)
    assert.deepEqual(mod, { ...normal, sample: sounds[key] })
    if (kind === 'fire') {
      assert.equal(mod?.cue, 'laser')
      assert.ok(mod?.rays?.length)
    }
  }
  assert.equal(worldCue(event('fire', 'quick-turn'), a, b, g)?.sample, undefined)
  assert.equal(worldCue(event('launch', '@lift'), a, b, g)?.cue, 'reflection')
  assert.equal(worldCue(event('drop'), a, b, g)?.sample, undefined)
  assert.equal(worldCue(event('beam'), a, b, g), undefined)
  flag.shot = { kind: 'wave' }
  assert.equal(worldCue(event('wave'), a, b, g), undefined, 'do not replay a wave on its own muzzle flash')
})

test('the native mixer has room for all custom clips without replacing local cues', () => {
  const header = readFileSync('native/gpu/mixer.hpp', 'utf8')
  const capacity = Number(header.match(/std::array<std::vector<float>, (\d+)> clips;/)?.[1])
  assert.ok(cueIds.length + MAX_ROOM_MODS * MAX_MOD_SOUNDS <= capacity)
  const slots = new FlagSounds((data, slot) => {
    assert.deepEqual(Buffer.from(data), wav)
    return slot + cueIds.length
  })
  assert.equal(slots.get(sample), cueIds.length)
  assert.equal(slots.get(sample), cueIds.length)
  const released: number[] = []
  slots.clear((slot) => released.push(slot))
  assert.deepEqual(released, [cueIds.length])
  assert.equal(slots.get(sample), cueIds.length)
})

test('invalid data and a failed output load use the ordinary clip without retrying on every shot', () => {
  let attempts = 0
  const slots = new FlagSounds(() => {
    attempts++
    throw Error('No device')
  })
  for (const value of [undefined, '/tmp/sound.wav', 'https://example.org/clip', 'UklGRg=='])
    assert.equal(slots.get(value), undefined)
  assert.equal(attempts, 0)
  assert.equal(slots.get(sample), undefined)
  assert.equal(slots.get(sample), undefined)
  assert.equal(attempts, 1)
  slots.clear()
  assert.equal(slots.get(sample), undefined)
  assert.equal(attempts, 2)
})

test('Web Audio preserves sample rate, length and signed little-endian PCM values', () => {
  const ctx = {
    createBuffer(channels: number, length: number, rate: number) {
      assert.equal(channels, 1)
      assert.equal(rate, wav.readUInt32LE(24))
      assert.equal(length * 2, wav.length - 44)
      const channel = new Float32Array(length)
      return { getChannelData: () => channel }
    },
  } as unknown as BaseAudioContext
  const clips = new FlagSounds((data) => flagBuffer(ctx, data))
  const buffer = clips.get(sample)!
  assert.ok(buffer)
  assert.equal(clips.get(sample), buffer)
  const channel = buffer.getChannelData(0)
  for (let i = 0; i < channel.length; i++) assert.equal(channel[i], wav.readInt16LE(44 + i * 2) / 32768)
})
