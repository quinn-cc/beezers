import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deflateRawSync } from 'node:zlib'
import { MatchStream } from '../src/client/match-stream.js'
import { loadLobby } from '../src/server/lobby.js'
import { Match } from '../src/server/match.js'
import { DT, neutral } from '../src/shared/types.js'
import { decode, encode } from '../src/shared/wire.js'
import { catalog } from './fixture.js'

test('Apocalypse accepts the public 2.5.0 welcome and compressed updates with team flags intact', () => {
  const slot = loadLobby(catalog, 10).servers.get('APOCTF')!
  const { rules, code } = slot
  const match = new Match(slot.catalog, rules, 73)
  const driver = match.add('a', 'April', rules.teams[0], 'comet')
  const flag = match.frame.teamFlags[1]
  match.goals.assign(flag, driver)
  const { teamFlags, pilots, ...rest } = match.frame
  const hello = decode(
    JSON.stringify({
      op: 'welcome',
      id: driver.id,
      watch: false,
      private: false,
      code,
      rules,
      frame: {
        ...rest,
        banners: teamFlags,
        pilots: pilots.map(({ teamFlag, ...p }) => ({ ...p, banner: teamFlag })),
      },
    }),
  )
  assert.ok(hello.op === 'welcome')
  assert.deepEqual(hello.frame.teamFlags, teamFlags)
  assert.equal(hello.frame.pilots[0].teamFlag, flag.team)
  const stream = new MatchStream(slot.catalog, hello, () => {})
  let now = performance.now()
  const draw = () => stream.sample((now += 1000 * DT), DT, neutral).f
  const first = draw()
  assert.equal(first.teamFlags.length, 2)
  assert.equal(first.teamFlags[1].owner, driver.id)
  assert.equal(first.teamFlags[1].x, first.pilots[0].x)

  // The snapshot has named objectives and event sources, but positional pilots.
  const { teamFlags: objectives, ...packed } = JSON.parse(encode(match.frame)).frame
  const source = { name: driver.name, team: driver.team, flag: '', banner: flag.team }
  const update = decode(
    deflateRawSync(
      JSON.stringify({
        op: 'frame',
        frame: {
          ...packed,
          tick: rest.tick + 3,
          banners: objectives,
          events: [{ kind: 'hit', x: 0, y: 0, z: 0, who: driver.id, source }],
        },
      }),
    ),
  )
  assert.ok(update.op === 'frame')
  assert.equal(update.frame.pilots[0].teamFlag, flag.team)
  assert.equal(update.frame.events[0].source?.teamFlag, flag.team)
  stream.accept(update, now)
  const next = draw()
  assert.equal(next.tick, rest.tick + 3)
  assert.equal(next.teamFlags[1].owner, driver.id)
  assert.equal(next.teamFlags[1].z, next.pilots[0].z)
})

test('empty team flag lists are valid, missing lists leave the room before rendering', () => {
  const slot = loadLobby(catalog, 10).servers.get('ROGUE2')!
  const { frame } = new Match(slot.catalog, slot.rules, 73)
  const current = decode(encode(frame))
  assert.ok(current.op === 'frame')
  assert.deepEqual(current.frame.teamFlags, [])
  for (const op of ['welcome', 'frame']) {
    const absent = decode(JSON.stringify({ op, frame: {} }))
    assert.equal(absent.op, 'depart')
  }
})
