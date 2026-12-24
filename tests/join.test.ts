import assert from 'node:assert/strict'
import { test } from 'node:test'
import { joinPrefs, newRules, quickRequest, requestFor, waitingRoom } from '../src/client/join.js'
import { defaultPrefs } from '../src/client/profile.js'
import { packetSchema } from '../src/server/protocol.js'
import { lineupFor } from '../src/shared/layout.js'
import { rogue } from '../src/shared/teams.js'
import { defaultGoal, modeInfo, type ClientPacket, type WaitingRoom } from '../src/shared/types.js'
import { catalog } from './fixture.js'

test('menu and command-line games use the same map lineup, rules and Rogue normalization', () => {
  const prefs = defaultPrefs(catalog)
  const defaults = structuredClone(catalog.defaults)
  for (const map of Object.values(catalog.maps)) {
    prefs.map = map.id
    for (const mode of Object.keys(modeInfo) as (keyof typeof modeInfo)[]) {
      prefs.mode = mode
      const menu = quickRequest(prefs, catalog)
      assert.deepEqual(menu, requestFor(catalog, prefs, 'quick'))
      assert.ok(packetSchema.safeParse(menu).success)
      const draft = newRules(prefs, catalog)
      assert.deepEqual(draft.teams, lineupFor(catalog, map))
      for (const action of ['quick', 'public', 'create'] as const) {
        const request = requestFor(catalog, prefs, action, '', '', 0)
        assert.equal(request.action, action)
        assert.equal(request.rules?.fill, 0)
        assert.equal(request.rules?.map, map.id)
        assert.equal(request.rules?.goal, defaultGoal(defaults, mode))
        assert.deepEqual(request.rules?.teams, mode === 'solo' ? [] : draft.teams)
        assert.equal(request.team, mode === 'solo' ? rogue : prefs.team)
        if (mode === 'solo') assert.ok(request.rules?.rogues && !request.rules.teamDesigns)
      }
    }
  }
  assert.deepEqual(catalog.defaults, defaults)
})

test('joining, watching and practicing never send local map rules to the host', () => {
  const prefs = defaultPrefs(catalog)
  const identity = joinPrefs(prefs, catalog)
  for (const action of ['join', 'watch'] as const) {
    assert.deepEqual(requestFor(catalog, prefs, action, 'abc234', 'wings', 5), {
      ...identity,
      action,
      code: 'ABC234',
    })
  }
  assert.deepEqual(requestFor(catalog, prefs, 'practice', 'abc234', 'wings'), {
    ...identity,
    action: 'practice',
    flag: 'wings',
  })
})

test('only unattended joins pick an offered team and ready up automatically', () => {
  const sent: ClientPacket[] = []
  const socket = { readyState: 1, send: (raw: string) => sent.push(packetSchema.parse(JSON.parse(raw))) }
  const rules = { ...catalog.defaults, mode: 'capture' as const, teams: ['red', 'green'] }
  const teams = { op: 'teams' as const, state: { rules, players: [] } }
  const lobby = {
    op: 'lobby' as const,
    state: {
      rules,
      id: 'a',
      leader: 'a',
      code: 'ABC234',
      listed: false,
      membersOnly: false,
      members: [],
      chat: [],
    },
  }
  waitingRoom(socket, teams, 'green')
  waitingRoom(socket, teams, 'absent')
  waitingRoom(socket, lobby, 'red')
  assert.deepEqual(sent.splice(0), [
    { op: 'lobby', action: { kind: 'team', team: 'green' } },
    { op: 'lobby', action: { kind: 'team', team: 'red' } },
    { op: 'lobby', action: { kind: 'ready', value: true } },
  ])
  const screens: WaitingRoom[] = []
  for (const packet of [teams, lobby]) waitingRoom(socket, packet, 'green', (room) => screens.push(room))
  assert.equal(sent.length, 0)
  assert.equal(screens[0].state, teams.state)
  screens[0].send({ kind: 'team', team: 'red' })
  socket.readyState = 3
  screens[1].send({ kind: 'ready', value: true })
  assert.deepEqual(sent, [{ op: 'lobby', action: { kind: 'team', team: 'red' } }])
})
