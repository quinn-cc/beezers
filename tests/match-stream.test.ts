import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MatchStream, opening, type Review, type Welcome } from '../src/client/match-stream.js'
import { DT, neutral, type ControlPacket, type Frame } from '../src/shared/types.js'
import { game } from './fixture.js'

test('the live team picker uses one read-only camera and switches to the admitted tank on welcome', () => {
  const { g, a, b } = game()
  const state = { rules: g.rules, players: [] }
  const preview = {
    frame: { ...g.frame, pilots: [] },
    id: a.id,
    code: 'VIEW',
    private: false,
    paced: true,
    driverPoses: true,
  }
  assert.equal(opening({ op: 'teams', state }, true), undefined)
  assert.equal(opening({ op: 'teams', state, preview }, false), undefined)
  const hello = opening({ op: 'teams', state, preview }, true)!
  const sent: ControlPacket[] = []
  const stream = new MatchStream(g.catalog, hello, (p) => sent.push(p))
  const field = stream.arena
  const observe = (time: number) => stream.sample(time, DT, () => assert.fail('pending input'), true)
  const camera = observe(100).viewer!
  assert.equal(camera.id, '')
  assert.ok(camera.y > 2 && stream.watching)
  assert.ok(!stream.delayed(12000))
  stream.accept({ op: 'frame', frame: { ...g.frame, tick: 3, pilots: [{ ...b, kills: 5 }] } }, 150)
  stream.accept({ op: 'teams', state: { ...state, players: [b], error: 'Team is full' } }, 151)
  assert.equal(hello.entry?.error, 'Team is full')
  const live = observe(170)
  assert.equal(live.f.pilots[0].kills, 5)
  assert.equal(live.viewer?.id, '')
  assert.equal(live.viewer?.x, camera.x)
  assert.equal(sent.length, 0)
  const welcome: Welcome = {
    ...preview,
    op: 'welcome',
    frame: { ...g.frame, tick: 4 },
    rules: g.rules,
    watch: false,
  }
  assert.equal(stream.accept({ ...welcome, id: 'another' }, 180), false)
  assert.equal(stream.accept(welcome, 200), true)
  assert.equal(hello.entry, undefined)
  assert.equal(stream.watching, false)
  assert.equal(stream.arena, field)
  assert.equal(stream.viewer?.id, a.id)
  const joined = stream.sample(220, DT, () => ({ ...neutral(), drive: 1 }))
  assert.equal(joined.viewer?.id, a.id)
  assert.equal(sent[0]?.seq, 1)
  assert.equal(sent[0]?.fire, false)
})

function setup(change: Partial<Welcome> = {}) {
  const { g, a, b } = game()
  g.frame.tick = 300
  const sent: ControlPacket[] = []
  const stream = new MatchStream(
    g.catalog,
    {
      op: 'welcome',
      frame: structuredClone(g.frame),
      rules: g.rules,
      id: a.id,
      code: 'ROOM',
      watch: false,
      private: true,
      paced: true,
      driverPoses: true,
      ...change,
    },
    (p) => sent.push(p),
  )
  let now = performance.now()
  const review = (status: Review['status']) =>
    stream.accept({ op: 'review', name: 'Race', status, position: 0, duration: 8 }, ++now)
  const frame = (tick: number, more: Partial<Frame> = {}) => {
    const data = { ...structuredClone(g.frame), tick, ...more }
    stream.accept({ op: 'frame', frame: data }, ++now)
    return data
  }
  const observe = () =>
    stream.sample(
      (now += DT * 1000),
      DT,
      () => assert.fail('No local controls while replaying or before live snapshots return'),
      true,
    )
  return { a, b, sent, stream, review, frame, observe }
}

test('loading, pausing, seeking and looping a replay stay on a separate observer clock', () => {
  const { a, b, sent, stream, review, frame, observe } = setup()
  const reports: string[] = []
  stream.onReports = (_, rows) => rows?.forEach((r) => reports.push(r.text))
  let resets = 0
  stream.onReviewReset = () => resets++
  const recorded: Partial<Frame> = {
    pilots: [a, { ...b, kills: 5 }],
    reports: [{ team: b.team, text: 'Brook scored' }],
    events: [{ kind: 'fire', who: b.id, x: b.x, y: b.y, z: b.z }],
  }
  review('load')
  assert.ok(stream.watching)
  observe()
  const first = frame(12, recorded)
  assert.equal(observe().f, first)
  assert.equal(stream.selected, b.id)
  assert.equal(stream.viewer?.id, b.id)
  assert.equal(stream.prediction.id, '')
  assert.equal(stream.live.latest.tick, 300)
  assert.equal(stream.events.length, 1)
  stream.events.length = 0
  review('play')
  frame(12, recorded)
  assert.deepEqual(reports, ['Brook scored'])
  assert.equal(stream.events.length, 0)
  stream.observer.select(a.id)
  const end = frame(45)
  assert.equal(observe().viewer?.id, a.id)
  review('pause')
  assert.equal(observe().f, end)
  assert.ok(!stream.delayed(performance.now() + 60000))
  const earlier = frame(15)
  assert.equal(observe().f, earlier)
  assert.equal(stream.observer.followingLeader, false)
  review('loop')
  frame(45)
  frame(12, recorded)
  assert.equal(observe().f.tick, 12)
  assert.deepEqual(reports, ['Brook scored', 'Brook scored'])
  assert.equal(stream.events.length, 1)
  assert.equal(stream.live.latest.tick, 300)
  review('stop')
  assert.equal(resets, 2)
  assert.ok(stream.observer.followingLeader)
  assert.equal(stream.review, undefined)
  assert.equal(stream.watching, false)
  assert.equal(stream.events.length, 0)
  assert.equal(stream.prediction, stream.live)
  observe()
  assert.equal(sent.length, 0)
  assert.ok(stream.delayed(performance.now() + 60000))
})

test('returning to live play discards stale poses and pending shots, preserving input sequence and launch timing', () => {
  for (const driverPoses of [true, false]) {
    const { a, stream, review, frame, sent, observe } = setup({ driverPoses })
    const move = () => ({ ...neutral(), drive: 1 })
    let now = performance.now()
    for (let i = 0; i < 8; i++) stream.sample((now += DT * 1000), DT, move)
    const previous = sent.at(-1)!
    const preview = stream.sample(now + 1, DT / 4, move, true).f.shots
    assert.equal(preview.length, Number(driverPoses))
    review('load')
    frame(20)
    review('stop')
    observe()
    assert.equal(sent.at(-1), previous)
    // A live tank keeps its placement even if it moves while we're watching.
    frame(500, { pilots: [{ ...a, seq: previous.seq, x: 37, z: 2 }] })
    const idle = stream.sample((now += 1000), DT, neutral)
    assert.equal(idle.viewer?.x, 37)
    assert.equal(idle.viewer?.z, 2)
    assert.equal(idle.f.shots.length, 0)
    assert.ok(!sent.at(-1)?.launch && sent.at(-1)!.seq > previous.seq)
    const immediate = stream.sample(now + 4, DT / 4, neutral, true)
    assert.equal(immediate.f.shots.length, Number(driverPoses))
    const fired = stream.sample(now + 17, DT * 0.75, () => ({ ...neutral(), fire: true }))
    assert.equal(fired.f.shots.length, Number(driverPoses))
    assert.equal(stream.events.filter((e) => e.kind === 'fire').length, Number(driverPoses))
    assert.equal(!!sent.at(-1)?.launch, driverPoses)
    assert.equal(sent.at(-1)?.fire, true)
  }
})

test('a spectator retains the live roster, map settings and spectator status after replay', () => {
  const { stream, frame, review, sent } = setup({ watch: true, id: 'watch' })
  const roster = [{ id: 'watch', name: 'Wren' }]
  review('load')
  frame(6, { pilots: [] })
  const empty = stream.sample(performance.now(), DT, neutral)
  assert.ok(empty.viewer && !empty.viewer.id)
  assert.equal(empty.f.pilots.length, 0)
  stream.accept({ op: 'observers', observers: roster }, 100)
  stream.accept(
    {
      op: 'settings',
      gravity: 7,
      physics: { ...stream.arena.catalog.physics, speed: 24 },
      rules: { ...stream.arena.rules, minutes: 16 },
    },
    105,
  )
  stream.accept({ op: 'pong', time: 95 }, 110)
  assert.equal(stream.accept({ op: 'depart', reason: 'Left the room.' }, 120), false)
  review('stop')
  frame(600)
  assert.equal(stream.watching, true)
  assert.deepEqual(stream.observers, roster)
  assert.equal(stream.arena.catalog.physics.speed, 24)
  assert.equal(stream.arena.map.gravity, 7)
  assert.equal(stream.arena.rules.minutes, 16)
  assert.equal(stream.ping, 15)
  assert.ok(stream.sample(performance.now(), DT, neutral).viewer?.id)
  assert.equal(sent.length, 0)
})
