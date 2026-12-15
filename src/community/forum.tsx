import { useState } from 'preact/hooks'
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Lock,
  LockOpen,
  MessageCircle,
  PenLine,
  Plus,
  Send,
  Trash2,
} from 'lucide-preact'
import { FeedbackTag } from './feedback.js'
import { feedbackStatus, type ForumFeed, type TopicView } from '../shared/community.js'
import { request } from '../client/ui/account.js'
import { useCommunity } from './api.js'

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const stamp = (time: number) => <time dateTime={new Date(time).toISOString()}>{dateFormat.format(time)}</time>
type Change = { topic: string; page?: number }
function SignIn() {
  return (
    <div class="row sign-post">
      <a href="#account">Sign in</a> or <a href="#register">create an account</a> to post.
    </div>
  )
}

export function Forum({
  user,
  topic,
  page,
  create,
  feedback = false,
  query = '',
}: {
  feedback?: boolean
  query?: string
  user?: string
  topic: string
  page: number
  create: boolean
}) {
  const section = feedback ? '#feedback' : '#forum'
  const path = (topic: string, page = 0) => section + '/' + topic + '/' + page + query
  const route = 'community/forum'
  const { data, run, busy, state, refresh, set } = useCommunity<TopicView | ForumFeed>(
    'forum?page=' + page + (topic ? '&topic=' + topic : ''),
  )
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [warning, warn] = useState('')
  const write = (action: { action: string; [name: string]: unknown }) =>
    void run(
      async () => {
        const result = await request<Change>(route, action)
        const link = path(result.topic, result.page ?? page)
        if (link !== location.hash) return { link }
        return { view: await request<TopicView>(route + '?topic=' + result.topic + '&page=' + page) }
      },
      (result) => {
        warn('')
        if (result.link) {
          location.hash = result.link
          return
        }
        if (result.view) set(result.view)
        if (body && action.action === 'reply') {
          setBody('')
          requestAnimationFrame(() => window.scrollTo(0, document.body.scrollHeight))
        }
      },
    )
  const main = !!data && 'topic' in data ? data : undefined
  const topics = !!data && 'topics' in data ? data.topics : undefined
  const details = main?.topic
  const canLock = main?.moderator || (details?.author === user && details?.locked !== 2)
  const editor = !user ? (
    <SignIn />
  ) : (
    <form
      class="panel stack pad"
      onSubmit={(e) => {
        e.preventDefault()
        if (!body.trim() || (create && title.trim().length < 3)) {
          warn('Enter a message and a topic title of at least three characters.')
          return
        }
        write(create ? { action: 'new', title, body } : { action: 'reply', topic, body })
      }}
    >
      {create && (
        <label class="form-label">
          Topic title
          <input
            required
            minLength={3}
            maxLength={90}
            value={title}
            onInput={(e) => setTitle(e.currentTarget.value)}
          />
        </label>
      )}
      <label class="form-label">
        {create ? 'Message' : 'Reply to this topic'}
        <textarea
          rows={create ? 7 : 4}
          required
          maxLength={3000}
          value={body}
          onInput={(e) => setBody(e.currentTarget.value)}
        />
      </label>
      {warning && (
        <p class="error-text" role="alert">
          {warning}
        </p>
      )}
      <div class="row">
        <button class="primary" disabled={busy || !body.trim() || (create && title.trim().length < 3)}>
          <Send />
          {create ? 'Post topic' : 'Post reply'}
        </button>
        {create && <a href="#forum">Cancel</a>}
        <small>{body.length} / 3000</small>
      </div>
    </form>
  )
  return (
    <>
      {(create || topic) && (
        <a class="line-link" href={section + query}>
          <ArrowLeft />
          {feedback ? 'All feedback' : 'All topics'}
        </a>
      )}
      <div class="title">
        <h2>{create ? 'New topic' : topic ? details?.title || 'Discussion' : 'Latest topics'}</h2>
        {!create && refresh}
        {!create && !topic && (
          <a class="primary" href={user ? '#forum/new' : '#account'}>
            {user ? <Plus /> : <PenLine />}
            {user ? 'New topic' : 'Sign in to post'}
          </a>
        )}
        {details && canLock && (
          <button
            class="secondary"
            disabled={busy}
            onClick={() => write({ action: 'lock', topic, locked: !details.locked })}
          >
            {details.locked ? <LockOpen /> : <Lock />}
            {details.locked ? 'Unlock topic' : 'Lock topic'}
          </button>
        )}
      </div>
      {details?.kind && (
        <div class="row report-meta">
          <FeedbackTag topic={details} />
          {details.platform && (
            <span>
              {details.platform}
              {details.version && ' · ' + details.version}
            </span>
          )}
          {main?.moderator && (
            <label>
              Set status
              <select
                value={details.status || 'Open'}
                disabled={busy}
                onChange={(e) => {
                  const status = e.currentTarget.value
                  e.currentTarget.value = details.status!
                  write({ action: 'status', topic, status })
                }}
              >
                {feedbackStatus.map((status) => (
                  <option key={status}>{status}</option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      {state}
      {create ? (
        editor
      ) : topics ? (
        <section class="panel">
          {topics.length ? (
            <>
              <div class="thread headings">
                <span>Topic</span>
                <span>Replies</span>
                <span>Last activity</span>
              </div>
              {topics.map((t) => (
                <a class="thread" key={t.id} href={path(t.id)}>
                  <span class="subject">
                    {t.locked ? <Lock aria-label="Locked" /> : <MessageCircle />}
                    <span>
                      <strong>{t.title}</strong>
                      <small>by {t.author}</small>
                    </span>
                  </span>
                  <span class="replies">
                    {t.replies}
                    <span> {t.replies === 1 ? 'reply' : 'replies'}</span>
                  </span>
                  {stamp(t.updated)}
                  <ChevronRight />
                </a>
              ))}
            </>
          ) : (
            <div class="empty">
              <MessageCircle />
              <h3>{page ? 'No more topics' : 'Start the conversation'}</h3>
              <p>
                {page
                  ? 'Go back one page to see earlier discussions.'
                  : 'Plan a match with other pilots, talk about maps or share tips for hosting a server.'}
              </p>
              {!user && <SignIn />}
            </div>
          )}
        </section>
      ) : main ? (
        <section class="panel">
          {main.posts.map((p) => (
            <article key={p.id}>
              <div class="author">
                <strong>{p.author}</strong>
                {stamp(p.created)}
                {!p.hidden && (p.author === user || main.moderator) && (
                  <button
                    class="link"
                    disabled={busy}
                    aria-label="Remove post"
                    title="Remove post"
                    onClick={() => {
                      if (confirm('Remove this post?')) write({ action: 'remove', post: p.id })
                    }}
                  >
                    <Trash2 />
                  </button>
                )}
              </div>
              {p.hidden ? <small>Post removed</small> : <p>{p.body}</p>}
            </article>
          ))}
        </section>
      ) : null}
      {!create && data && (data.more || page > 0) && (
        <nav class="row paging" aria-label="Pages">
          {page > 0 && (
            <a href={path(topic, page - 1)}>
              <ArrowLeft />
              Previous
            </a>
          )}{' '}
          <span>Page {page + 1}</span>
          {data.more && (
            <a href={path(topic, page + 1)}>
              Next
              <ArrowRight />
            </a>
          )}
        </nav>
      )}
      {main && (
        <div class="reply">
          {details?.locked ? (
            <p class="row">
              <Lock />
              This topic is locked.
            </p>
          ) : (
            editor
          )}
        </div>
      )}
    </>
  )
}
