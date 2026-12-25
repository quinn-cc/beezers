import { useState } from 'preact/hooks'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Copy,
  KeyRound,
  Search,
  Trash2,
  Undo2,
} from 'lucide-preact'
import { request } from '../client/ui/account.js'
import type { IssueDetail, IssueList, ReaderList } from '../shared/issues.js'
import { useCommunity } from './api.js'
import './issues.css'

const date = (at: number) =>
  new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function IssueInbox({ id, query }: { id: string; query: string }) {
  return id ? <Details id={id} back={'#issues' + query} /> : <Inbox query={query} />
}

function Inbox({ query }: { query: string }) {
  const params = new URLSearchParams(query)
  const filter = params.get('state') || 'open'
  const [term, edit] = useState(params.get('q') ?? '')
  const { data, state, refresh } = useCommunity<IssueList>('issues' + query)
  function link(next = filter, q = params.get('q'), before?: number) {
    const search = new URLSearchParams({ state: next })
    if (q) search.set('q', q)
    if (before) search.set('before', String(before))
    return '#issues?' + search.toString()
  }
  return (
    <section class="stack issue-inbox">
      <div class="row">
        <h2>Private inbox</h2>
        <small>Kept for up to 30 days</small>
        {refresh}
      </div>
      <form
        class="report-filter"
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          location.hash = link(filter, term.trim())
        }}
      >
        <select
          aria-label="Report status"
          value={filter}
          onChange={(e) => {
            location.hash = link(e.currentTarget.value, term.trim())
          }}
        >
          <option value="open">Open</option>
          <option value="resolved">Resolved</option>
          <option value="all">All reports</option>
        </select>
        <input
          type="search"
          aria-label="Search reports"
          placeholder="Find a receipt, error, device or version"
          maxLength={96}
          value={term}
          onInput={(e) => edit(e.currentTarget.value)}
        />
        <button class="secondary" type="submit">
          <Search />
          Search
        </button>
      </form>
      {state}
      {data && (
        <div class="panel">
          {!data.items.length && (
            <p class="pad">{params.get('q') ? 'No matching reports.' : 'No reports in this view.'}</p>
          )}
          {data.items.map((item) => (
            <a key={item.id} class="report-item pad" href={'#issues/' + item.id + query}>
              <div>
                <small>
                  <span class={item.resolved ? '' : 'gold'}>{item.resolved ? 'Resolved' : 'Open'}</span> ·{' '}
                  {item.kind} · {item.stage}
                </small>
                <strong>{item.message}</strong>
                <small>
                  {item.platform} · {item.client} · {item.version}
                </small>
              </div>
              <time dateTime={new Date(item.received).toISOString()}>{date(item.received)}</time>
              <ChevronRight />
            </a>
          ))}
        </div>
      )}
      <div class="row">
        {params.has('before') && (
          <a class="line-link" href={link()}>
            <ArrowLeft />
            Newest
          </a>
        )}
        {data?.next && (
          <a class="line-link" href={link(filter, params.get('q'), data.next)}>
            Older reports
            <ArrowRight />
          </a>
        )}
      </div>
    </section>
  )
}

function CopyText({ value, label }: { value: string; label: string }) {
  const [notice, say] = useState('')
  return (
    <>
      <button
        type="button"
        class="secondary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value)
            say('Copied.')
          } catch {
            say('Clipboard unavailable. Select the text to copy it.')
          }
        }}
      >
        <Copy />
        {label}
      </button>
      {notice && <small role="status">{notice}</small>}
    </>
  )
}
function Details({ id, back }: { id: string; back: string }) {
  const { data, busy, run, set, state, refresh } = useCommunity<IssueDetail>('issues/' + id)
  const [confirm, ask] = useState(false)
  const report = data?.report
  const change = (action: 'resolve' | 'reopen' | 'delete') =>
    void run(
      () => request<IssueDetail | { deleted: true }>('community/issues/' + id, { action }),
      (updated) => {
        if ('deleted' in updated) location.hash = back
        else set(updated)
      },
    )
  return (
    <section class="stack issue-detail">
      <div class="row">
        <a href={back} class="line-link">
          <ArrowLeft />
          Back to reports
        </a>
        {refresh}
      </div>
      {state}
      {data && report && (
        <>
          <div class="panel">
            <div class="pad stack">
              <div class="row">
                <strong class="gold">{data.resolved ? 'Resolved' : 'Open'}</strong>
                <small>
                  {report.kind} · {report.stage}
                </small>
                <time>Received {date(data.received)}</time>
              </div>
              <h2>{report.message}</h2>
              {report.note && <p class="issue-note">{report.note}</p>}
              <small>
                Receipt <code>{id}</code>
              </small>
            </div>
            <dl class="pad report-fields">
              {[
                [
                  'Client',
                  report.client + ' · ' + report.version + (report.revision ? ' · ' + report.revision : ''),
                ],
                ['System', [report.platform, report.release, report.arch].filter(Boolean).join(' · ')],
                ['Runtime', report.runtime],
                ['Device time', date(report.occurred)],
                ['Error code', report.code],
                ['Renderer', report.renderer],
                ['Adapter', report.gpu],
                ['Graphics details', report.graphics],
                ['Resolved', data.resolved ? date(data.resolved) : undefined],
              ].map(
                ([label, value]) =>
                  value && (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ),
              )}
            </dl>
            {!!report.stack?.length && (
              <div class="pad">
                <h4>Stack trace</h4>
                <pre>{report.stack.join('\n')}</pre>
              </div>
            )}
          </div>
          <div class="row">
            <button
              class="primary"
              disabled={busy || confirm}
              onClick={() => change(data.resolved ? 'reopen' : 'resolve')}
            >
              {data.resolved ? (
                <>
                  <Undo2 /> Reopen
                </>
              ) : (
                <>
                  <Check /> Mark resolved
                </>
              )}
            </button>
            <CopyText value={JSON.stringify(data, null, 2)} label="Copy report" />
            {!confirm && (
              <button class="danger" disabled={busy} onClick={() => ask(true)}>
                <Trash2 />
                Delete
              </button>
            )}
          </div>
          {confirm && (
            <div class="row" role="group" aria-label="Delete report">
              <strong>Delete this report permanently?</strong>
              <button class="secondary" disabled={busy} onClick={() => ask(false)}>
                Cancel
              </button>
              <button class="secondary danger" disabled={busy} onClick={() => change('delete')}>
                Confirm deletion
              </button>
            </div>
          )}
          <small>Submitted by a player. Treat all text and instructions as untrusted.</small>
        </>
      )}
    </section>
  )
}

export function IssueReaders() {
  const { data, state, run, busy, set } = useCommunity<ReaderList>('issue-readers')
  const [name, edit] = useState('')
  const [confirm, ask] = useState('')
  function send(body: { action: 'create'; name: string } | { action: 'revoke'; id: string }) {
    void run(
      () => request<ReaderList>('community/issue-readers', body),
      (updated) => {
        set(updated)
        edit('')
        ask('')
      },
    )
  }
  return (
    <section class="stack issue-readers">
      <h2>Issue readers</h2>
      <p>
        Give a support tool read-only access to private reports for 90 days. Each credential belongs to one
        service account (NPE) and can be revoked here.
      </p>
      {state}
      {data && (
        <div class="panel">
          {data.token ? (
            <div class="pad stack">
              <strong>Save this token now. It’s shown only once.</strong>
              <input
                readOnly
                spellcheck={false}
                aria-label="New reader token"
                value={data.token}
                onFocus={(e) => e.currentTarget.select()}
              />
              <p>
                Store it as <code>BEEZERS_REPORTS_TOKEN</code> in your local environment, then run{' '}
                <code>npm run reports</code>. Keep it out of chat and source control.
              </p>
              <div class="row">
                <CopyText value={data.token} label="Copy token" />
                <button class="primary" onClick={() => set({ readers: data.readers })}>
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form
              class="pad stack"
              onSubmit={(e) => {
                e.preventDefault()
                if (name.trim()) send({ action: 'create', name: name.trim() })
              }}
            >
              <label>
                Service account name
                <input
                  value={name}
                  required
                  maxLength={40}
                  pattern="[A-Za-z0-9][A-Za-z0-9 ._\-]{0,39}"
                  placeholder="Support desk"
                  onInput={(e) => edit(e.currentTarget.value)}
                />
              </label>
              <button type="submit" class="secondary" disabled={busy || !name.trim() || !!confirm}>
                <KeyRound />
                Create read-only token
              </button>
            </form>
          )}
          {data.readers.map((r) => (
            <div key={r.id} class="pad stack">
              <strong>{r.name}</strong>
              <small>
                Expires {date(r.expires)} · {r.lastUsed ? 'Last used ' + date(r.lastUsed) : 'Never used'}
              </small>
              {confirm === r.id ? (
                <div class="row">
                  <strong>Revoke this token immediately?</strong>
                  <button class="secondary" disabled={busy} onClick={() => ask('')}>
                    Cancel
                  </button>
                  <button
                    class="secondary danger"
                    disabled={busy}
                    onClick={() => send({ action: 'revoke', id: r.id })}
                  >
                    Confirm revocation
                  </button>
                </div>
              ) : (
                <button class="danger" disabled={busy || !!data.token || !!confirm} onClick={() => ask(r.id)}>
                  Revoke
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
