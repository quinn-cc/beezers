import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadCatalog } from '../src/server/catalog.js'
import { Match } from '../src/server/match.js'
import { Prediction } from '../src/client/prediction.js'
import { DT, HZ, neutral, type ControlPacket, type Frame } from '../src/shared/types.js'
import { dist, wrap } from '../src/shared/geometry.js'
import { decode, encode } from '../src/shared/wire.js'

const { catalog } = loadCatalog()

test('the first spawn sends only a request, then starts the pose clock on host placement', () => {
  const game = new Match(catalog, { ...catalog.defaults, flags: 'none', fill: 0 })
  const pilot = game.add('p', 'Driver', 'kites', 'comet', false, 'balance', 'wait')
  const sent: ControlPacket[] = []
  const predict = new Prediction(
    game,
    pilot.id,
    structuredClone(game.frame),
    (packet) => sent.push(packet),
    true,
    true,
  )
  predict.sample(100, 6 * DT, () => ({ ...neutral(), drive: 1, fire: true }))
  assert.equal(sent.length, 0)
  predict.sample(120, DT, () => ({ ...neutral(), drive: 1, fire: true, identify: true }))
  assert.deepEqual(sent, [{ ...neutral(), op: 'input', seq: 1, identify: true }])
  game.input(pilot.id, sent[0])
  game.advance()
  predict.sample(160, 2 * DT, neutral)
  assert.equal(sent.length, 1)
  predict.receive(structuredClone(game.frame), 161)
  predict.sample(180, DT, () => ({ ...neutral(), drive: 1 }))
  assert.equal(sent[1].pose?.placement, 1)
  assert.equal(sent[1].seq, 2)
  game.input(pilot.id, sent[1])
  for (let n = 0; n < 3; n++) game.advance()
  assert.equal(pilot.seq, 2)
  assert.ok(Math.hypot(pilot.vx, pilot.vz) > 0)
})

for (const latency of [0, 4, 8, 14]) {
  test(
    'local prediction reconciles under ' + Math.round((2000 * latency) / HZ) + ' ms round trip delay',
    () => {
      const game = new Match(catalog, { ...catalog.defaults, flags: 'none', fill: 0 })
      const p = game.add('p', 'Test', 'kites', 'comet')
      game.frame.stage = 'play'
      game.frame.remaining = 60
      const outbound = new Map<number, ControlPacket>()
      const incoming = new Map<number, Frame>()
      let tick = 0
      const predictor = new Prediction(game, p.id, structuredClone(game.frame), (packet) =>
        outbound.set(tick + latency, packet),
      )
      const input = neutral()
      let largestStep = 0,
        prev = { ...p }
      for (tick = 0; tick < 325; tick++) {
        input.drive = tick < 130 ? 0.82 : 0
        input.turn = tick >= 32 && tick < 48 ? 0.6 : 0
        input.jump = tick === 62
        const time = (tick * 1000) / HZ
        const v = predictor.sample(time, DT, () => input).pilots[0]
        if (tick === 2) assert(v.z < game.base(p)[1])
        largestStep = Math.max(largestStep, dist(v, prev))
        prev = v
        const message = outbound.get(tick)
        if (message) game.input(p.id, message)
        game.advance()
        if (tick % 3 === 0) {
          const received = decode(encode(game.frame))
          assert(received.op === 'frame')
          incoming.set(tick + latency, received.frame)
          game.drainEvents()
        }
        const snapshot = incoming.get(tick)
        if (snapshot) predictor.receive(snapshot, time)
      }
      assert(largestStep < 0.5, 'Unexpected position discontinuity of ' + largestStep)
      assert(dist(prev, p) < 0.004)
      assert(Math.abs(wrap(prev.yaw - p.yaw)) < 0.002)
      assert.equal(p.grounded, true)
      assert.equal(prev.y, p.y)
      assert.equal(p.y, 0) // The long leap finishes on the field.
    },
  )
}
