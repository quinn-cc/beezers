import type { LobbyInput, LobbyState } from '../shared/types.js'
import type { Room, Client } from './rooms.js'

// The same socket stays attached from admission to play, so a reservation
// cannot be claimed by a different guest during the handoff.
export class Waiting {
  readonly ready = new Set<string>()
  private chat: LobbyState['chat'] = []
  private sequence = 0
  private touched = performance.now()
  private throttle = new Map<string, number>()
  constructor(
    readonly room: Room,
    public leader: string,
  ) {}
  get owner() {
    return [...this.room.clients].find((c) => c.id === this.leader)
  }
  get count() {
    return this.ready.size + 1
  }
  expired(now: number) {
    return now - this.touched > 15 * 60 * 1000
  }
  private send(peer: Client, error?: string) {
    const { match, code, unlisted, membersOnly, clients } = this.room
    const members = [...clients].map((c) => {
      const pilot = match.player(c.id)
      return {
        id: c.id,
        name: c.name,
        team: pilot?.team ?? '',
        model: pilot?.model ?? '',
        watch: c.watch,
        verified: !!c.player,
        badge: this.room.control.badge(c),
        ready: !c.watch && (c.id === this.leader || this.ready.has(c.id)),
      }
    })
    peer.send({
      op: 'lobby',
      state: {
        id: peer.id,
        leader: this.leader,
        code,
        listed: !unlisted,
        membersOnly,
        rules: match.rules,
        members,
        chat: this.chat,
        error,
      },
    })
  }
  update() {
    this.touched = performance.now()
    for (const c of this.room.clients) this.send(c)
  }
  leave(peer: Client) {
    this.throttle.delete(peer.id)
    this.ready.delete(peer.id)
    if (peer.id === this.leader) {
      const next = [...this.room.clients].find((c) => !c.watch)
      if (!next) {
        for (const c of this.room.clients) c.depart('The last driver left the lobby.')
        return
      }
      // Leadership permits starting the match. It conveys no command or group rights.
      this.leader = next.id
      this.ready.delete(next.id)
    }
    this.update()
  }
  act(peer: Client, cmd: LobbyInput, now: number) {
    const members = this.room.clients
    if (!members.has(peer)) return false
    if (cmd.kind === 'chat') {
      if (now < peer.nextChat) return false
      peer.nextChat = now + 450
      this.chat.push({
        id: ++this.sequence,
        name: peer.name,
        badge: this.room.control.badge(peer),
        text: cmd.text,
      })
      if (this.chat.length > 18) this.chat.shift()
    } else if (cmd.kind === 'ready') {
      if (
        peer.watch ||
        peer.id === this.leader ||
        this.ready.has(peer.id) === cmd.value ||
        now < (this.throttle.get(peer.id) ?? 0)
      )
        return false
      this.throttle.set(peer.id, now + 220)
      if (cmd.value) this.ready.add(peer.id)
      else this.ready.delete(peer.id)
    } else if (peer.id === this.leader) {
      if (cmd.kind === 'start') {
        if ([...members].every((c) => c.watch || c.id === this.leader || this.ready.has(c.id))) return true
        this.send(peer, 'All drivers must be ready first.')
        return false
      }
      const other = [...members].find((c) => c.id === cmd.id)
      if (other && other !== peer && !other.operator && !other.creator && !other.groupAdmin)
        other.depart('The host removed you from the lobby.')
      else this.send(peer, 'That player cannot be removed.')
      return false
    } else return false
    this.update()
    return false
  }
}
