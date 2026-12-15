import { useState } from 'preact/hooks'
import {
  ArrowLeft,
  ArrowRight,
  Bug,
  ChevronRight,
  Lightbulb,
  MessageCircle,
  Search,
  Send,
} from 'lucide-preact'
import { AccountForm, request } from '../client/ui/account.js'
import {
  feedbackPlatforms,
  feedbackStatus,
  type FeedbackKind,
  type ForumFeed,
  type ForumTopic,
} from '../shared/community.js'
import { useCommunity } from './api.js'

export function FeedbackTag({ topic }: { topic: ForumTopic }) {
  if (!topic.kind) return null
  return (
    <>
      <span class={`report-kind ` + topic.kind}>
        {topic.kind === 'bug' ? (
          <>
            <Bug />
            Bug
          </>
        ) : (
          <>
            <Lightbulb />
            Feature
          </>
        )}
      </span>
      <span class="report-state" data-status={topic.status}>
        {topic.status}
      </span>
    </>
  )
}

export function Feedback({ query, user }: { query: string; user?: string }) {
  const args = new URLSearchParams(query)
  const page = Number(args.get('page')) || 0
  const search = args.get('q') || ''
  const { data, state, refresh } = useCommunity<ForumFeed>('feedback?' + args)
  const link = (p: number) => {
    const copy = new URLSearchParams(args)
    if (p) copy.set('page', String(p))
    else copy.delete('page')
    return '#feedback' + (copy.size ? '?' + copy : '')
  }
  const filter = (form: HTMLFormElement) => {
    const next = new URLSearchParams()
    for (const [name, value] of new FormData(form))
      if (String(value).trim()) next.set(name, String(value).trim())
    location.hash = '#feedback' + (next.size ? '?' + next : '')
  }
  return (
    <>
      <div class="report-actions">
        <a class="panel" href="#feedback/feature">
          <Lightbulb />
          <span>
            <strong>Suggest a feature</strong>
            <small>Share an idea for the game or website.</small>
          </span>
          <ChevronRight />
        </a>
        <a class="panel" href="#feedback/bug">
          <Bug />
          <span>
            <strong>Report a bug</strong>
            <small>Tell us what went wrong and how to reproduce it.</small>
          </span>
          <ChevronRight />
        </a>
      </div>
      <div class="title">
        <h2>Recent feedback</h2>
        {refresh}
      </div>
      <form
        class="report-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          filter(e.currentTarget)
        }}
      >
        <input
          type="search"
          name="q"
          aria-label="Search titles"
          placeholder="Search titles"
          maxLength={90}
          value={search}
        />
        <select
          name="kind"
          aria-label="Feedback type"
          value={args.get('kind') || ''}
          onChange={(e) => filter(e.currentTarget.form!)}
        >
          <option value="">All types</option>
          <option value="feature">Features</option>
          <option value="bug">Bugs</option>
        </select>
        <select
          name="status"
          aria-label="Filter by status"
          value={args.get('status') || ''}
          onChange={(e) => filter(e.currentTarget.form!)}
        >
          <option value="">All statuses</option>
          {feedbackStatus.map((status) => (
            <option key={status}>{status}</option>
          ))}
        </select>
        <button class="secondary" aria-label="Search feedback">
          <Search />
          <span>Search</span>
        </button>
      </form>
      {state}
      {data && (
        <section class="panel">
          {data.topics.length ? (
            data.topics.map((t) => (
              <a class="report-row" key={t.id} href={'#feedback/' + t.id + '/0' + query}>
                <FeedbackTag topic={t} />
                <span class="report-caption">
                  <strong>{t.title}</strong>
                  <small>
                    {t.author}
                    {t.platform && ' · ' + t.platform} ·{' '}
                    <time dateTime={new Date(t.updated).toISOString()}>
                      {new Date(t.updated).toLocaleDateString(undefined, { dateStyle: 'medium' })}
                    </time>
                  </small>
                </span>
                <span class="report-count">
                  <MessageCircle />
                  {t.replies} {t.replies === 1 ? 'reply' : 'replies'}
                </span>
                <ChevronRight />
              </a>
            ))
          ) : (
            <div class="empty">
              <MessageCircle />
              {args.size ? (
                <>
                  <h3>No matches</h3>
                  <a class="line-link" href="#feedback">
                    Show all feedback
                  </a>
                </>
              ) : (
                <>
                  <h3>No feedback yet</h3>
                  <p>
                    {user
                      ? 'Use one of the buttons above to start a discussion.'
                      : 'Sign in with your Beezers account to share an idea or report a problem.'}
                  </p>
                </>
              )}
            </div>
          )}
        </section>
      )}
      {data && (data.more || page > 0) && (
        <nav class="row paging" aria-label="Pages">
          {page > 0 && (
            <a href={link(page - 1)}>
              <ArrowLeft /> Previous
            </a>
          )}
          <span>Page {page + 1}</span>
          {data.more && (
            <a href={link(page + 1)}>
              Next
              <ArrowRight />
            </a>
          )}
        </nav>
      )}
    </>
  )
}

export function NewFeedback({ kind, user }: { kind: FeedbackKind; user?: string }) {
  const bug = kind === 'bug'
  const [busy, work] = useState(false)
  const [error, report] = useState('')
  const post = async (form: HTMLFormElement) => {
    if (busy) return
    const data = new FormData(form)
    const field = (name: string) => String(data.get(name) || '').trim()
    const title = field('title')
    let body = field('details')
    if (title.length < 3 || !body)
      return report('Enter a title of at least three characters and a description.')
    const steps = field('steps')
    const expected = field('expected')
    if (steps) body += '\n\nSteps to reproduce\n' + steps
    if (expected) body += '\n\nExpected result\n' + expected
    const feedback = bug ? { kind, platform: field('platform'), version: field('version') } : { kind }
    work(true)
    report('')
    const route = location.hash
    try {
      const { topic } = await request<{ topic: string }>('community/forum', {
        action: 'new',
        title,
        body,
        feedback,
      })
      if (location.hash === route && form.isConnected) location.hash = '#feedback/' + topic + '/0'
    } catch (e) {
      report(e instanceof Error ? e.message : 'Could not post your feedback.')
    } finally {
      work(false)
    }
  }
  return (
    <>
      <a class="line-link" href="#feedback">
        <ArrowLeft />
        All feedback
      </a>
      <div class="layout report-form">
        <div class="stack">
          <h2>{bug ? 'Report a bug' : 'Suggest a feature'}</h2>
          <p>
            {bug
              ? 'Include the map, flag or setting involved so we can try the same thing.'
              : 'Describe a change you’d like to see and how it would help players.'}
          </p>
          {user ? (
            <small>
              This post and your pilot name will be public. Leave out passwords, private messages and join
              codes.
            </small>
          ) : (
            <small>Sign in or create a verified account to post. You’ll return here automatically.</small>
          )}
        </div>
        {!user ? (
          <section class="panel pad">
            <AccountForm start="login" />
          </section>
        ) : (
          <form
            class="panel pad stack"
            onSubmit={(e) => {
              e.preventDefault()
              void post(e.currentTarget)
            }}
          >
            <label class="form-label">
              Title
              <input
                required
                name="title"
                minLength={3}
                maxLength={90}
                placeholder={bug ? 'What went wrong?' : 'Summarize your idea'}
              />
            </label>
            {bug && (
              <div class="report-system">
                <label class="form-label">
                  Platform
                  <select required name="platform">
                    <option value="">Select platform</option>
                    {feedbackPlatforms.map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                </label>
                <label class="form-label">
                  Version (optional)
                  <input name="version" maxLength={40} placeholder="Game or browser version" />
                </label>
              </div>
            )}
            <label class="form-label">
              {bug ? 'What happened?' : 'How would it work?'}
              <textarea name="details" required rows={bug ? 4 : 7} maxLength={bug ? 1350 : 3000} />
            </label>
            {bug && (
              <>
                <label class="form-label">
                  Steps to reproduce (optional)
                  <textarea name="steps" rows={3} maxLength={1000} />
                </label>
                <label class="form-label">
                  Expected result (optional)
                  <textarea name="expected" rows={2} maxLength={550} />
                </label>
              </>
            )}
            {error && (
              <p class="error-text" role="alert">
                {error}
              </p>
            )}
            <div class="row">
              <button class="primary" disabled={busy}>
                <Send />
                {busy ? 'Posting…' : bug ? 'Post bug report' : 'Post suggestion'}
              </button>
              <a href="#feedback">Cancel</a>
            </div>
          </form>
        )}
      </div>
    </>
  )
}
