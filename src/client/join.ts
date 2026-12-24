import type { Catalog, Rules } from '../shared/content.js'
import { lineupRules } from '../shared/layout.js'
import { matchSides, preferredSide, rogue } from '../shared/teams.js'
import {
  defaultGoal,
  PROTOCOL,
  type JoinRequest,
  type ServerPacket,
  type WaitingRoom,
} from '../shared/types.js'
import type { Prefs } from './profile.js'

export function joinPrefs(p: Prefs, c: Catalog) {
  return {
    op: 'join',
    version: PROTOCOL,
    revision: c.revision,
    name: p.name,
    team: p.team,
    model: p.model,
  } as const
}

// This draft can still switch modes. Normalize the selected sides only
// when submitting it, just as the custom room editor does.
export function newRules(p: Prefs, c: Catalog): Rules {
  return {
    ...c.defaults,
    difficulty: p.difficulty,
    mode: p.mode,
    goal: defaultGoal(c.defaults, p.mode),
    map: p.map,
    ...lineupRules(c, c.maps[p.map]),
  }
}

export function requestFor(
  c: Catalog,
  p: Prefs,
  action: JoinRequest['action'],
  code = '',
  flag = '',
  fill?: number,
): JoinRequest {
  const request: JoinRequest = { ...joinPrefs(p, c), action }
  if (action === 'quick' || action === 'create' || action === 'public') {
    const rules = matchSides(newRules(p, c))
    if (fill !== undefined) rules.fill = fill
    request.rules = rules
    if (rules.mode === 'solo') request.team = rogue
  } else if (action === 'practice') request.flag = flag
  else request.code = code.toUpperCase()
  return request
}

export function quickRequest(p: Prefs, c: Catalog) {
  return requestFor(c, p, 'quick')
}

// Interactive clients choose on this connection. Headless launches and
// benchmarks without a lobby view use the server's offered lineup.
export function waitingRoom(
  socket: { readonly readyState: number; send(data: string): void },
  packet: Extract<ServerPacket, { op: 'teams' | 'lobby' }>,
  preferred: string,
  show?: (room: WaitingRoom) => void,
) {
  const room: WaitingRoom = {
    state: packet.state,
    send: (action) => {
      if (socket.readyState === 1) socket.send(JSON.stringify({ op: 'lobby', action }))
    },
  }
  if (show) show(room)
  else if (packet.op === 'teams')
    room.send({ kind: 'team', team: preferredSide(packet.state.rules, preferred) })
  else room.send({ kind: 'ready', value: true })
}
