import { z } from 'zod'
import type { GroupItem, GroupLink, GroupRole } from '../../shared/community.js'
import { id, Problem } from './db.js'
import type { Actor, Accounts } from './identity.js'

const reference = z.string().regex(/^[a-f0-9]{24}$/)
const name = z
  .string()
  .trim()
  .min(2)
  .max(36)
  .regex(/^[\p{L}\p{N} ._-]+$/u)
const link = z.enum(['operator', 'member'])
const player = z.string().trim().min(1).max(16)
const edit = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('create'), name, role: z.enum(['player', 'admin']) }),
  z.strictObject({ action: z.literal('invite'), group: reference, name: player, link }),
  z.strictObject({ action: z.literal('answer'), group: reference, link, accept: z.boolean() }),
  z.strictObject({ action: z.literal('remove'), group: reference, link, name: player }),
  z.strictObject({ action: z.literal('use'), group: reference, enabled: z.boolean(), restrict: z.boolean() }),
  z.strictObject({ action: z.literal('delete'), group: reference }),
])
type Crew = { id: string; owner: string; name: string; role: GroupRole; host: string }
type Entry = {
  user: string
  name: string
  accepted: number
  enabled: number
  restrict_join: number
  link: GroupLink
}
export class Groups {
  constructor(private auth: Accounts) {}
  private get db() {
    return this.auth.db
  }
  list(user: Actor): GroupItem[] {
    const rows = this.db.all<Crew>(
      `SELECT DISTINCT g.id,g.name,g.owner,g.role,a.name AS host FROM crews g
    JOIN accounts a ON g.owner=a.id JOIN affiliations p ON p.crew=g.id
    WHERE p.user=? ORDER BY g.name`,
      user.id,
    )
    return rows.map((g) => {
      const links = this.db.all<Entry>(
        `SELECT p.*,a.name AS name FROM affiliations p JOIN accounts a ON a.id=p.user
       WHERE p.crew=? ORDER BY a.handle`,
        g.id,
      )
      const me = links.filter((e) => e.user === user.id)
      const member = me.some((e) => e.link === 'member' && !!e.accepted)
      const op = me.find((e) => e.link === 'operator' && e.accepted)
      const owner = g.owner === user.id
      return {
        id: g.id,
        name: g.name,
        owner: g.host,
        role: g.role,
        member,
        shared: !!op,
        enabled: !!op?.enabled,
        restrict: !!op?.restrict_join,
        invitations: me.filter((e) => !e.accepted).map((e) => e.link),
        players: links
          .filter((e) => owner || ((op || member) && e.link === 'member' && e.accepted))
          .map((e) => ({ name: e.name, accepted: !!e.accepted, link: e.link })),
      }
    })
  }
  change(me: Actor, data: unknown) {
    const cmd = edit.parse(data)
    this.db.atomic(() => {
      if (cmd.action === 'create') {
        const count = this.db.one<{ n: number }>('SELECT count(*) AS n FROM crews WHERE owner=?', me.id)
        if ((count?.n ?? 0) >= 32) throw new Problem('You can own up to 32 groups.')
        const key = id()
        const result = this.db.run(
          'INSERT OR IGNORE INTO crews VALUES(?,?,?,?,?)',
          key,
          me.id,
          cmd.name,
          cmd.role,
          this.auth.now(),
        )
        if (!result.changes) throw new Problem('You already have a group with that name.', 409)
        this.db.run(
          "INSERT INTO affiliations(crew,user,link,accepted,enabled) VALUES(?,?,'operator',1,1),(?,?,'member',1,0)",
          key,
          me.id,
          key,
          me.id,
        )
        return
      }
      const crew = this.db.one<Crew>('SELECT * FROM crews WHERE id=?', cmd.group)
      if (!crew) throw new Problem('Group not found.', 404)
      const owner = me.id === crew.owner
      switch (cmd.action) {
        case 'invite': {
          if (!owner) throw new Problem('Only the group owner can invite people.', 403)
          const target = this.auth.find(cmd.name)
          if (!target) throw new Problem('No registered player has that name.', 404)
          if (target.id === me.id) throw new Problem('You already own this group.')
          const count = this.db.one<{ n: number }>(
            'SELECT count(*) AS n FROM affiliations WHERE user=? OR crew=?',
            target.id,
            cmd.group,
          )
          if ((count?.n ?? 0) >= 512) throw new Problem('Group membership limit reached.')
          const changed = this.db.run(
            'INSERT OR IGNORE INTO affiliations(crew,user,link) VALUES(?,?,?)',
            crew.id,
            target.id,
            cmd.link,
          )
          if (!changed.changes) throw new Problem('This player already has an invitation or access.', 409)
          break
        }
        case 'answer': {
          const result = this.db.run(
            cmd.accept
              ? 'UPDATE affiliations SET accepted=1 WHERE crew=? AND user=? AND link=? AND accepted=0'
              : 'DELETE FROM affiliations WHERE crew=? AND user=? AND link=? AND accepted=0',
            crew.id,
            me.id,
            cmd.link,
          )
          if (!result.changes) throw new Problem('Invitation not found.', 404)
          break
        }
        case 'use': {
          const updated = this.db.run(
            "UPDATE affiliations SET enabled=?,restrict_join=? WHERE crew=? AND user=? AND link='operator' AND accepted=1",
            Number(cmd.enabled),
            Number(cmd.enabled && cmd.restrict),
            cmd.group,
            me.id,
          )
          if (!updated.changes) throw new Problem('This group has not been shared with you.', 403)
          break
        }
        case 'remove': {
          const target = this.auth.find(cmd.name)
          if (!target || target.id === crew.owner || (!owner && target.id !== me.id))
            throw new Problem('You cannot remove that player.', 403)
          const result = this.db.run(
            'DELETE FROM affiliations WHERE crew=? AND user=? AND link=?',
            cmd.group,
            target.id,
            cmd.link,
          )
          if (!result.changes) throw new Problem('No such membership or invitation.', 404)
          break
        }
        case 'delete':
          if (!owner) throw new Problem('Only the owner can delete a group.', 403)
          this.db.run('DELETE FROM crews WHERE id=?', cmd.group)
      }
    })
    return this.list(me)
  }
  restricted(host: string) {
    return !!this.db.one(
      "SELECT 1 FROM affiliations WHERE user=? AND link='operator' AND enabled=1 AND accepted=1 AND restrict_join=1 LIMIT 1",
      host,
    )
  }
  // A role comes from the intersection of the host's explicit grants and
  // the player's accepted memberships. Group names are never credentials.
  access(host: string, player: string) {
    const result = this.db.one<{ admin: number; permitted: number }>(
      `SELECT MAX(g.role='admin') AS admin, MAX(h.restrict_join) AS permitted
     FROM affiliations h JOIN crews g ON g.id=h.crew JOIN affiliations p ON h.crew=p.crew
     WHERE h.user=? AND h.link='operator' AND h.enabled=1 AND h.accepted=1
       AND p.user=? AND p.link='member' AND p.accepted=1`,
      host,
      player,
    )
    return { admin: !!result?.admin, permitted: !!result?.permitted }
  }
}
