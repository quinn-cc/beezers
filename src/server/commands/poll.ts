import { CommandError, allowed, requireValue } from '../../shared/commands.js'
import { alive, HZ } from '../../shared/types.js'
import type { Client } from '../rooms.js'
import type { RoomConsole } from './console.js'
import type { ServerAPI } from './pack.js'
import { member } from './users.js'
import { resetFlags } from './game.js'

type Ballot = {
  title: string
  until: number
  passedAt?: number
  voters: Set<string>
  votes: Map<string, boolean>
  apply: () => void
}
// The electorate and target are captured by identity at the start of the
// poll. Joining twice or changing a callsign never adds another vote.
export class Poll {
  private current?: Ballot
  private next = 0
  constructor(private readonly control: RoomConsole) {}
  private get tickNo() {
    return this.control.room.match.frame.tick
  }
  status() {
    const p = this.current
    if (!p) return 'No active poll. Use /help poll to see the options.'
    const yes = [...p.votes.values()].filter(Boolean).length
    const end = p.passedAt ? p.passedAt + HZ * 3 : p.until
    const time = Math.ceil(Math.max(0, end - this.tickNo) / HZ)
    return [
      p.title,
      yes +
        ' yes · ' +
        (p.votes.size - yes) +
        ' no · ' +
        p.voters.size +
        ' eligible · ' +
        time +
        (p.passedAt ? ' s to veto' : ' s left'),
    ]
  }
  start(c: Client, args: string[]) {
    requireValue(!this.current, 'There is already an active poll.')
    requireValue(
      !c.watch && !this.control.muted.has(c.account),
      'Only active, unmuted drivers can start a vote.',
    )
    requireValue(this.tickNo >= this.next, 'Wait for the next poll window.')
    const room = this.control.room
    const voters = new Set([...room.clients].filter((peer) => !peer.watch).map((peer) => peer.account))
    const op = args[0]?.toLowerCase()
    let apply: () => void,
      title = ''
    if (op === 'set') {
      requireValue(args.length === 3, 'Use set, variable name and value.')
      apply = this.control.variables.prepare(args[1], args[2])
      title = args.join(' ')
    } else if (op === 'flagreset') {
      title = 'reset unused flags'
      apply = () => resetFlags(room, 'unused')
    } else {
      requireValue(
        args.length >= 2 && ['kick', 'ban', 'kill'].includes(op),
        'Choose kill, kick, ban, flagreset or set.',
      )
      const target = member(room, args.slice(1).join(' '))
      requireValue(target.id !== c.id, 'Choose another player.')
      requireValue(
        !target.client || this.control.rank(target.client) === 'player',
        'That player has protected access.',
      )
      requireValue(
        op === 'kill' ? target.pilot && alive(target.pilot) : target.client,
        'That action is unavailable for this player.',
      )
      title = op + ' ' + target.name
      apply = () => {
        const client = target.client
        requireValue(
          !client || (room.clients.has(client) && this.control.rank(client) === 'player'),
          'Player unavailable.',
        )
        if (op === 'kill') {
          const p = room.match.player(target.id)
          requireValue(p && alive(p), 'Player unavailable.')
          room.match.combat.eliminate(p)
        } else if (client) {
          if (op === 'ban') this.control.bans.add('id', client.account, Date.now() + 30 * 60000, 'Room vote')
          client.depart(op === 'ban' ? 'Banned by room vote for 30 minutes.' : 'Kicked by room vote.')
        }
      }
    }
    this.current = { voters, votes: new Map([[c.account, true]]), until: this.tickNo + 30 * HZ, title, apply }
    this.next = this.tickNo + 45 * HZ
    this.control.broadcast([
      c.name + ' proposes to ' + title + '. Use /vote yes or /vote no within 30 seconds.',
    ])
  }
  vote(c: Client, token: string) {
    const p = this.current
    requireValue(p && !p.passedAt, 'There is no open vote.')
    requireValue(!c.watch && p.voters.has(c.account), 'Only drivers present at the start can vote.')
    requireValue(!p.votes.has(c.account), 'Your vote has already been counted.')
    const yes = /^(yes|y|1|yea|si|sí|ja|oui|sim|true|sure)$/i.test(token)
    requireValue(yes || /^(no|n|0|nay|nein|non|nao|não|false|nope)$/i.test(token), 'Choose yes or no.')
    p.votes.set(c.account, yes)
    return 'Vote counted.'
  }
  veto(c: Client) {
    requireValue(allowed(this.control.rank(c), 'admin'), 'Requires admin access.')
    requireValue(this.current, 'There is no active poll.')
    this.control.broadcast([c.name + ' vetoed the poll · ' + this.current.title])
    this.current = undefined
  }
  tick() {
    const p = this.current
    if (!p) return
    if (p.passedAt) {
      if (this.tickNo < p.passedAt + HZ * 3) return
      this.current = undefined
      try {
        p.apply()
        this.control.broadcast(['Vote enacted · ' + p.title])
      } catch (e) {
        this.control.broadcast([e instanceof CommandError ? e.message : 'Vote could not be applied.'])
      }
      return
    }
    const yes = [...p.votes.values()].filter(Boolean).length
    const total = p.voters.size
    if (yes > total / 2) {
      this.control.broadcast([
        'Vote passed · ' + yes + ' of ' + total + '. Administrators have 3 seconds to veto.',
      ])
      p.passedAt = this.tickNo
    } else if (p.votes.size - yes >= total / 2 || this.tickNo >= p.until) {
      this.control.broadcast(['Vote failed · ' + yes + ' of ' + total])
      this.current = undefined
    }
  }
}
export function ballots(api: ServerAPI) {
  api.provide('ballot', ({ definition, context: { control, peer }, args }) => {
    if (definition.option === 'veto' || (definition.option === 'start' && args[0] === 'veto'))
      return control.poll.veto(peer)
    if (definition.option === 'vote' || args[0] === 'vote') return control.poll.vote(peer, args.at(-1) ?? '')
    if (!args.length || args[0] === 'status') return control.poll.status()
    control.poll.start(peer, args)
  })
}
