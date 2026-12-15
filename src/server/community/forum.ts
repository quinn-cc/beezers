import { z } from 'zod'
import { id, Problem } from './db.js'
import type { Accounts, Actor } from './identity.js'
import type { ForumFeed, ForumTopic, ForumPost, TopicView } from '../../shared/community.js'

const ref = z.string().regex(/^[0-9a-f]{24}$/)
const body = z
  .string()
  .trim()
  .min(1)
  .max(3000)
  .regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f\p{Cf}]*$/u)
const action = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('new'),
    title: z
      .string()
      .trim()
      .min(3)
      .max(90)
      .regex(/^[^\p{Cc}\p{Cf}]+$/u),
    body,
  }),
  z.strictObject({ action: z.literal('reply'), topic: ref, body }),
  z.strictObject({ action: z.literal('remove'), post: ref }),
  z.strictObject({ action: z.literal('lock'), topic: ref, locked: z.boolean() }),
])
const feed = `SELECT t.id,t.title,a.name AS author,t.updated,t.locked,
  (SELECT max(0,count(*)-1) FROM posts p WHERE p.topic=t.id) AS replies
  FROM topics t JOIN accounts a ON t.author=a.id `
const limit = 30

export class Forum {
  constructor(
    private accounts: Accounts,
    private moderator?: string,
  ) {}
  private get db() {
    return this.accounts.db
  }
  private mod(actor?: Actor) {
    return !!actor && actor.id === this.moderator
  }
  list(actor: Actor | undefined, page: number): ForumFeed {
    const topics = this.db.all<ForumTopic>(
      feed + 'ORDER BY t.updated DESC,t.rowid DESC LIMIT ? OFFSET ?',
      limit + 1,
      page * limit,
    )
    return { topics: topics.slice(0, limit), more: topics.length > limit, moderator: this.mod(actor) }
  }
  read(topicId: string, page: number, actor?: Actor): TopicView {
    const topic = this.db.one<ForumTopic>(feed + 'WHERE t.id=?', ref.parse(topicId))
    if (!topic) throw new Problem('Topic not found.', 404)
    const posts = this.db.all<ForumPost>(
      `SELECT p.id,p.body,p.hidden,p.created,a.name AS author FROM posts p
     JOIN accounts a ON p.author=a.id WHERE p.topic=? ORDER BY p.created,p.rowid LIMIT ? OFFSET ?`,
      topicId,
      limit + 1,
      page * limit,
    )
    return { moderator: this.mod(actor), topic, posts: posts.slice(0, limit), more: posts.length > limit }
  }
  change(actor: Actor, input: unknown) {
    const cmd = action.parse(input)
    this.accounts.limits.take('forum:' + actor.id, 30, 5 * 60000)
    const now = this.accounts.now()
    return this.db.atomic(() => {
      if (cmd.action === 'remove') {
        const row = this.db.one<{ topic: string; author: string }>(
          'SELECT topic,author FROM posts WHERE id=?',
          cmd.post,
        )
        if (!row) throw new Problem('Post not found.', 404)
        if (!this.mod(actor) && row.author !== actor.id)
          throw new Problem('You can only remove your own posts.', 403)
        this.db.run("UPDATE posts SET hidden=1,body='' WHERE id=?", cmd.post)
        return { topic: row.topic }
      }
      if (cmd.action === 'lock') {
        const row = this.db.one<{ author: string; locked: number }>(
          'SELECT author,locked FROM topics WHERE id=?',
          cmd.topic,
        )
        if (!row) throw new Problem('Topic not found.', 404)
        const moderator = this.mod(actor)
        if (!moderator && (row.author !== actor.id || row.locked === 2))
          throw new Problem('Only the topic author or moderator can change this.', 403)
        this.db.run('UPDATE topics SET locked=? WHERE id=?', cmd.locked ? (moderator ? 2 : 1) : 0, cmd.topic)
        return { topic: cmd.topic }
      }
      const key = cmd.action === 'new' ? id() : cmd.topic
      if (cmd.action === 'new') {
        this.accounts.limits.take('topics:' + actor.id, 6, 5 * 60000)
        this.db.run(
          'INSERT INTO topics(id,title,author,updated) VALUES(?,?,?,?)',
          key,
          cmd.title,
          actor.id,
          now,
        )
      } else {
        const topic = this.db.one<{ locked: number }>('SELECT locked FROM topics WHERE id=?', cmd.topic)
        if (!topic) throw new Problem('Topic not found.', 404)
        if (topic.locked) throw new Problem('This topic is locked.', 403)
        this.db.run('UPDATE topics SET updated=? WHERE id=?', now, key)
      }
      this.db.run(
        'INSERT INTO posts(id,author,topic,body,created) VALUES(?,?,?,?,?)',
        id(),
        actor.id,
        key,
        cmd.body,
        now,
      )
      const n = this.db.one<{ n: number }>('SELECT count(*) AS n FROM posts WHERE topic=?', key)!.n
      return { topic: key, page: Math.floor((n - 1) / limit) }
    })
  }
}
