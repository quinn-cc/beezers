import assert from 'node:assert/strict'
import { KeyDrive } from '../src/client/input.js'
import { Prediction } from '../src/client/prediction.js'
import { decode, encode } from '../src/shared/wire.js'
import { dist, randomSeed, wrap } from '../src/shared/geometry.js'
import { neutral, HZ, type Pilot, type Frame, type ControlPacket } from '../src/shared/types.js'
import { game, place } from '../tests/fixture.js'
// Replay the real controls, predictor, authoritative match and encoded
// snapshots on separate clocks. Callback dispatch can trail its reported
// animation time. An extra identify edge requests one input every step.
const results = { runs: 0, releases: 0, back: 0, twist: 0, drift: 0, turnDrift: 0, gap: 0, angle: 0 }
function trial(hz: number, jitter: number, seed: number, profile: string, pressure = false) {
  const { g, a, b } = game({ flags: 'none', minutes: 5 })
  place(a, 0.13, 42.391, Math.PI * 0.1867)
  place(b, 119, 110)
  const rng = randomSeed(seed)
  const up: { packet: ControlPacket; time: number }[] = [],
    down: { frame: Frame; time: number }[] = []
  let t = 0,
    tick = 0,
    hostTime = 0,
    prev: Pilot | undefined,
    frame = 0
  const route = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
    [-1, -1],
  ]
  const actions: { time: number; next: number; drive: number; turn: number }[] = []
  for (let time = 500, i = 0; i < 28; i++) {
    const [drive, turn] = route[i % route.length]
    const next = time + 50 + 570 * rng()
    actions.push({ time, next, drive, turn })
    time = next + 405 + 100 * rng()
  }
  const slow = profile === 'busy',
    variable = profile === 'variable',
    chunky = profile === 'spike'
  const predict = new Prediction(
    g,
    a.id,
    structuredClone(g.frame),
    (packet) => {
      up.push({ packet, time: Math.max(up.at(-1)?.time ?? 0, hostTime + jitter * (0.5 + rng())) })
    },
    true,
    !process.env.LEGACY,
  )
  const keys = new KeyDrive()
  let pressedK = -1,
    releasedK = -1
  let rest: Pilot | undefined,
    back = 0,
    twist = 0
  let k = 0
  for (; k < actions.length && t < 40000;) {
    const old = t
    if (variable) t += (1000 / 60) * (rng() < 0.24 ? 2 : 1)
    else if (chunky) t += (1000 / hz) * (rng() < 0.035 ? 3 : 1)
    else t = (1000 * ++frame) / hz
    t = Math.round(t * 10) / 10
    hostTime = Math.max(
      hostTime + 0.32,
      t + (slow || variable || chunky ? 1 + Math.pow(rng(), 3) * Math.min(28, 1700 / hz) : 1),
    )
    while (((tick + 1) * 1000) / HZ <= hostTime) {
      tick++
      while (up.length && up[0].time <= (tick * 1000) / HZ) g.input(a.id, up.shift()!.packet)
      g.advance()
      if (tick % 3 === 0) {
        const q = decode(encode(g.frame))
        if (q.op === 'frame')
          down.push({
            frame: q.frame,
            time: Math.max(down.at(-1)?.time ?? 0, (tick * 1000) / HZ + jitter * (0.55 + rng())),
          })
      }
      g.drainEvents()
    }
    while (down.length && down[0].time <= hostTime) {
      const { frame, time } = down.shift()!
      predict.receive(frame, time)
    }
    const { time, next, drive, turn } = actions[k]

    if (hostTime >= time && pressedK !== k) {
      pressedK = k
      if (drive) keys.press('drive', drive < 0 ? 'reverse' : 'forward', time)
      if (turn) keys.press('turn', turn < 0 ? 'left' : 'right', time)
    }
    if (hostTime >= next && releasedK !== k) {
      releasedK = k
      keys.release('drive', next)
      keys.release('turn', next)
    }
    const v = predict.sample(t, (t - old) / 1000, (until) => ({
      ...neutral(),
      ...keys.step(false, 'direct', until),
      identify: pressure,
    })).pilots[0]

    if (hostTime >= next && prev) {
      // Include the last moving frame. Looking only at parked pairs
      // misses a backward step on the transition itself.
      const advance = (v.x - prev.x) * Math.sin(v.yaw) - (v.z - prev.z) * Math.cos(v.yaw)
      back -= Math.min(0, advance * Math.sign(drive))
      twist -= Math.min(0, wrap(v.yaw - prev.yaw) * Math.sign(turn))
      if (!v.spin && !v.vx && !v.vz) {
        rest ??= v
        results.drift = Math.max(results.drift, dist(v, rest))
        results.turnDrift = Math.max(results.turnDrift, Math.abs(wrap(v.yaw - rest.yaw)))
      }
      if (hostTime - next > 374) {
        const gap = dist(v, a),
          angle = Math.abs(wrap(v.yaw - a.yaw))
        results.back = Math.max(results.back, back)
        results.twist = Math.max(results.twist, twist)
        results.gap = Math.max(results.gap, gap)
        results.angle = Math.max(results.angle, angle)
        assert.ok(
          rest &&
            back < 0.002 &&
            twist < 0.00005 &&
            gap < 0.003 &&
            angle < 0.00005 &&
            results.drift < 0.002 &&
            results.turnDrift < 0.00005,
          JSON.stringify({ hz, jitter, seed, profile, pressure, k, results }),
        )
        results.releases++
        k++
        rest = undefined
        back = twist = 0
      }
    }
    prev = v
  }
  assert.equal(k, actions.length)
  results.runs++
}
const seeds = [
  27, 1700, 1, 19, 1330, 331, 292, 4129, 4279, 8882, 1345, 1509, 1313, 123, 324, 988, 997, 612, 68851, 522,
  12818, 41, 51526, 8417, 238184, 12893, 3523, 4525,
]
for (const seed of seeds)
  for (const lag of [1.5, 18, 51]) {
    for (const hz of [48, 60, 75]) {
      trial(hz, lag, seed, 'spike')
      trial(hz, lag, seed, 'spike', true)
      trial(hz, lag, seed, 'regular')
      trial(hz, lag, seed, 'busy')
    }
    trial(60, lag, seed, 'variable')
    for (const hz of [90, 120, 165, 239.94, 360]) trial(hz, lag, seed, 'spike')
  }
console.log(results)
