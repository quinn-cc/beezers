// Rebuild the weapon effects with `node --import tsx scripts/weapon-sounds.ts`.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { samples } from '../src/shared/samples.js'

const rate = 22050
const tau = 2 * Math.PI

function sequence(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

export function meltSound() {
  const random = sequence(0x6d656c74)
  const frames = Math.round(1.52 * rate)
  const body = new Float64Array(frames)

  // A bubble pinches off, rings upward as its neck closes and damps
  // quickly. Stagger the larger gulps so the tail resolves into drips.
  function bubble(time: number, hz: number, decay: number, level: number) {
    const start = Math.floor(time * rate)
    const rise = 0.25 + 0.66 * random()
    const skew = 0.15 + random() * 0.2
    let phase = 0
    for (let i = start; i < frames; i++) {
      const age = (i - start) / (decay * rate)
      if (age > 6) break
      const ring = Math.exp(-age)
      phase += (tau * hz * (1 + rise * (1 - ring))) / rate
      const pop = Math.sin(phase) + skew * ring * Math.sin(2.07 * phase)
      body[i] += level * (1 - ring ** 16) * ring * (pop + (random() - 0.5) * ring * 0.24)
    }
  }

  // Fine hot foam at first. As the hull flows off its treads the
  // bubbles in the spreading pool become larger, deeper and less frequent.
  for (let i = 0; i < 360; i++) {
    const t = 1.13 * random() ** 1.72
    const hz = (540 + 2950 * random() ** 2) / (1 + 2.45 * t)
    bubble(t, hz, 0.002 + 4 / hz, (0.022 + 0.1 * random()) * (1 - 0.75 * t))
  }
  for (let i = 0; i < 57; i++) {
    const t = 0.018 + 0.88 * random()
    const hz = (315 + 820 * random() ** 2) / (1 + 1.65 * t)
    bubble(t, hz, 0.008 + 3.5 / hz, 0.065 + 0.13 * random())
  }
  for (const [t, hz, level] of [
    [0.012, 465, 0.41],
    [0.082, 354, 0.38],
    [0.17, 244, 0.43],
    [0.268, 304, 0.51],
    [0.311, 182, 0.63],
    [0.394, 243, 0.42],
    [0.485, 158, 0.54],
    [0.572, 302, 0.29],
    [0.63, 207, 0.44],
    [0.746, 141, 0.45],
    [0.862, 254, 0.28],
    [0.935, 169, 0.37],
    [1.082, 134, 0.28],
    [1.15, 323, 0.12],
    [1.315, 198, 0.17],
  ])
    bubble(t, hz, 0.017 + 4 / hz, level)

  // A wet rush as the base of the pool spreads, under the individual pops.
  let stream = 0,
    rumble = 0
  for (let i = 0; i < frames; i++) {
    const t = i / rate
    const surge = Math.exp(-((t - 0.34) ** 2) / 0.034)
    stream += (random() * 2 - 1 - stream) * (0.14 + 0.52 * Math.exp(-5 * t))
    rumble += (stream - rumble) * 0.045
    body[i] += (stream - rumble) * (0.14 + 0.26 * surge) * Math.exp(-1.65 * t)
    body[i] += rumble * surge * 0.53
  }

  return pcm(frames, (i) => {
    const fade = Math.min(1, i / 90, (frames - i - 1) / (0.24 * rate))
    return 0.84 * fade * Math.tanh(2.23 * body[i])
  })
}

// The shield flexes with a short pressure pulse. The higher, detuned
// harmonics spring back and dissipate while the low note sinks.
export function shieldSound() {
  const random = sequence(0x73686c64)
  const frames = Math.round(0.26 * rate)
  let core = 0,
    field = 0,
    noise = 0
  return pcm(frames, (i, channel) => {
    const t = i / rate
    if (!channel) {
      core += (tau * (98 + 411 * Math.exp(-81 * t))) / rate
      field += (tau * (725 - 405 * Math.exp(-18 * t) + 1180 * Math.exp(-130 * t))) / rate
      noise += (random() * 2 - 1 - noise) * 0.65
    }
    const impact = 0.67 * Math.sin(core) * Math.exp(-34 * t) + 0.48 * noise * Math.exp(-150 * t)
    const flex = Math.sin(field + 2.35 * Math.sin(1.48 * field) * Math.exp(-32 * t))
    const glass = Math.sin(1.51 * field) + 0.48 * Math.sin(2.91 * field)
    const shimmer = (0.36 * flex + 0.18 * glass) * Math.exp(-15 * t)
    const fade = Math.min(1, i / 26, (frames - i - 1) / (0.064 * rate))
    return 0.8 * fade * Math.tanh(1.52 * (impact + shimmer))
  })
}

// Each round fits the shortest space between shots, including pitch
// variation. A rough crack, the falling report and the bolt closing.
export function machineGunSound() {
  const random = sequence(0x62656c74)
  const frames = Math.round(0.031 * rate)
  const body = new Float64Array(frames)
  let pressure = 0,
    low = 0,
    mid = 0
  for (let i = 0; i < frames; i++) {
    const t = i / rate
    const noise = 2 * random() - 1
    mid += 0.52 * (noise - mid)
    low += 0.095 * (mid - low)
    pressure += (tau * (92 + 231 * Math.exp(-290 * t))) / rate
    const crack = (noise - mid) * 1.96 * Math.exp(-130 * t)
    const bark = (mid - low) * 1.56 * Math.exp(-72 * t)
    const thump = (0.6 * Math.sin(pressure) + 1.75 * low) * Math.exp(-74 * t)
    body[i] = crack + bark + thump
  }
  for (const [time, hz, level] of [
    [0.001, 2730, 0.22],
    [0.008, 1160, 0.16],
    [0.015, 3480, 0.18],
    [0.021, 1820, 0.16],
  ]) {
    const start = Math.round(time * rate)
    for (let i = start; i < frames; i++) {
      const t = (i - start) / rate
      const ring = Math.sin(tau * hz * t) + 0.61 * Math.sin(tau * hz * 1.83 * t)
      body[i] += level * (ring + (random() - 0.5) * 3.4) * Math.exp(-385 * t)
    }
  }
  const shaped = body.map((x) => Math.tanh(2.33 * x))
  return pcm(frames, (i) => {
    const fade = Math.min(1, i / 4, (frames - i - 1) / 111)
    const edge = (shaped[i - 1] ?? 0) + (shaped[i + 1] ?? 0)
    return 0.735 * fade * (0.7 * shaped[i] + 0.15 * edge)
  })
}

// Gruesome Killer uses the same deep, slowed explosion. Master its own
// copy so normal blasts keep the original recording and playback level.
export function mushroomSound() {
  const source = readFileSync(new URL('../public/sounds/explosion.wav', import.meta.url))
  const frames = (source.length - 44) / 4
  const weights = [1, 8, 28, 56, 70, 56, 28, 8, 1]
  return pcm(frames, (i, channel) => {
    const read = (j: number) =>
      source.readInt16LE(44 + 4 * Math.max(0, Math.min(frames - 1, j)) + 2 * channel) / 32768
    const sample = read(i)
    // A symmetric high shelf boosts the crack without delaying the bass.
    let smooth = 0
    for (let k = 0; k < weights.length; k++) smooth += (read(i + k - 4) * weights[k]) / 256
    const boosted = 1.26 * (sample + 2 * (sample - smooth))
    const excess = Math.abs(boosted) - 0.68
    const limited = excess <= 0 ? boosted : Math.sign(boosted) * (0.68 + 0.225 * Math.tanh(excess / 0.225))
    return limited * Math.min(1, i / 14, (frames - 1 - i) / 220)
  })
}

// Interleaved stereo, 16-bit PCM at the same rate as the bundled cues.
function pcm(frames: number, sample: (index: number, channel: number) => number) {
  const wave = Buffer.alloc(44 + frames * 4)
  wave.write('RIFF', 0)
  wave.writeUInt32LE(wave.length - 8, 4)
  wave.write('WAVEfmt ', 8)
  wave.writeUInt32LE(16, 16)
  wave.writeUInt16LE(1, 20)
  wave.writeUInt16LE(2, 22)
  wave.writeUInt32LE(rate, 24)
  wave.writeUInt32LE(rate * 4, 28)
  wave.writeUInt16LE(4, 32)
  wave.writeUInt16LE(16, 34)
  wave.write('data', 36)
  wave.writeUInt32LE(wave.length - 44, 40)
  for (let i = 0; i < frames; i++)
    for (let channel = 0; channel < 2; channel++)
      wave.writeInt16LE(Math.round(32767 * sample(i, channel)), 44 + i * 4 + channel * 2)
  return wave
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = new URL('./wav-manifest.json', import.meta.url)
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  const generate = {
    melt: meltSound,
    mushroom: mushroomSound,
    machineGun: machineGunSound,
    absorb: shieldSound,
  }
  for (const cue of Object.keys(generate) as (keyof typeof generate)[]) {
    const bytes = generate[cue]()
    const name = samples[cue] + '.wav'
    manifest[cue] = {
      name,
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    }
    writeFileSync(new URL('../public/sounds/' + name, import.meta.url), bytes)
  }
  writeFileSync(path, JSON.stringify(manifest, null, 2) + '\n')
}
