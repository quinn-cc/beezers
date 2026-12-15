import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { Prediction } from '../src/client/prediction.js'
import { decode, encode } from '../src/shared/wire.js'
import { dist, randomSeed, wrap } from '../src/shared/geometry.js'
import { neutral, HZ, type Frame, type ControlPacket, type Pilot } from '../src/shared/types.js'
import { game, place } from '../tests/fixture.js'

// Use a real authority and the usual compressed frames. Step display time
// independently of 60 Hz physics and 20 Hz broadcast time. This also models
// browsers which miss a refresh, even if their average frame rate is high.
function trial(hz: number, jitter: number, turn: boolean, seed: number) {
  const { g, a, b } = game({ flags: 'none', minutes: 5 })
  place(a, 0, 40)
  place(b, 100, 100)
  const rng = randomSeed(seed)
  const up: { time: number; packet: ControlPacket }[] = [],
    down: { time: number; frame: Frame }[] = []
  let now = 0,
    tick = 0,
    prev: Pilot | undefined,
    steps = 0,
    vsyncs = 0,
    last = 0
  const prediction = new Prediction(
    g,
    a.id,
    structuredClone(g.frame),
    (packet) => {
      up.push({ time: Math.max(now + jitter * (0.6 + rng()), up.at(-1)?.time ?? 0), packet })
    },
    true,
    !process.env.LEGACY,
  )
  const errors: number[] = [],
    yaw: number[] = [],
    holds: number[] = []
  let stops = 0,
    residual = 0
  const run = turn ? 16500 : 7700
  while (now < run) {
    const frameTime = 1000 / hz
    const gap = rng() < 0.025 ? 2 : 1
    // Quantize timestamps, not periods. Fractional refresh (239.94 Hz)
    // alternates 4.1 and 4.2 ms when privacy rounding is active.
    vsyncs += gap
    const end = Math.round(vsyncs * frameTime * 10) / 10
    while (((tick + 1) * 1000) / HZ <= end) {
      tick++
      while (up.length && up[0].time <= (tick * 1000) / HZ) g.input(a.id, up.shift()!.packet)
      g.advance()
      if (tick % 3 === 0) {
        const f = decode(deflateRawSync(encode(g.frame)))
        if (f.op === 'frame')
          down.push({
            time: Math.max((tick * 1000) / HZ + jitter * (0.55 + rng()), down.at(-1)?.time ?? 0),
            frame: f.frame,
          })
      }
      g.drainEvents()
    }
    while (down.length && down[0].time <= end) {
      const { time, frame } = down.shift()!
      prediction.receive(frame, time)
    }
    now = end
    const dt = (now - last) / 1000
    let current = 0
    const v = prediction.sample(now, dt, () => {
      ++steps
      current = 1
      const moving = now >= 250 && now < run - 400 && (!turn || now % 2430 < 2110)
      return { ...neutral(), drive: moving ? 1 : 0, turn: turn && moving ? 1 : 0 }
    }).pilots[0]
    if (prev && now > 400 && prev.vx === 0 && prev.vz === 0 && v.vx === 0 && v.vz === 0) {
      holds.push(dist(v, prev))
      if (dist(v, prev) > 0.001 || Math.abs(wrap(v.yaw - prev.yaw)) > 0.0001) residual++
    }
    if (prev && Math.hypot(prev.vx, prev.vz) > 24.9 && Math.hypot(v.vx, v.vz) > 24.9 && now > 400) {
      const delta = dist(v, prev)
      errors.push(Math.abs(delta / dt - 25))
      yaw.push(Math.abs(wrap(v.yaw - prev.yaw) / dt - (turn ? Math.PI / 4 : 0)))
      if (delta < 0.00001 && !current) stops++
    }
    last = now
    prev = v
  }
  const rates = (a: number[]) => {
    a.sort((a, b) => a - b)
    return [0.95, 0.99, 1].map((q) => +a[Math.floor(q * (a.length - 1))].toFixed(5))
  }
  const data = {
    hz,
    seed,
    jitter,
    turn,
    steps,
    samples: errors.length,
    linear: rates(errors),
    angular: rates(yaw),
    holds: rates(holds),
    stops,
    residual,
  }
  assert.ok(Number.isFinite(data.linear[2]))
  assert.equal(data.stops, 0, 'Moving view stalled at ' + hz)
  assert.equal(data.residual, 0, 'Camera drift after release at ' + hz)
  assert.ok(data.angular[1] < 0.002 && data.linear[1] < 0.06, JSON.stringify(data))
  return data
}
for (const seed of (process.env.SEEDS ?? '13565').split(',').map(Number))
  for (const delay of [1.5, 18, 51])
    for (const turn of [false, true])
      for (const hz of [59.94, 60, 75, 90, 120, 144, 165, 239.94, 240, 360]) {
        console.log(JSON.stringify(trial(hz, delay, turn, seed)))
      }
