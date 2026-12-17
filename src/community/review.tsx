import { useMemo, useState } from 'preact/hooks'
import { ArrowLeft, ArrowRight, ShieldCheck, UserPlus } from 'lucide-preact'
import { request } from '../client/ui/account.js'
import { modSize } from '../client/mod-bank.js'
import { digestMod, type ModPack } from '../shared/mods.js'
import type {
  ReviewAction,
  ReviewList,
  Reviewers as ReviewerList,
  SubmissionDetail,
  Submissions,
} from '../shared/marketplace.js'
import { useCommunity } from './api.js'

const names: Record<ReviewList, string> = {
  mine: 'My submissions',
  queue: 'Review queue',
  published: 'Published mods',
}
const labels: Record<ReviewAction, string> = {
  approve: 'Approve',
  reject: 'Reject',
  revoke: 'Revoke',
  withdraw: 'Withdraw',
}
const date = (time: number) =>
  new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function SubmissionList({ view, page }: { view: ReviewList; page: number }) {
  const { data, state, refresh } = useCommunity<Submissions>('mods?view=' + view + '&page=' + page)
  const link = '#mods/' + view + '/'
  return (
    <div class="stack">
      <div class="row">
        <h2>{names[view]}</h2>
        {refresh}
      </div>
      {state}
      {data && (
        <div class="panel">
          {!data.items.length && <p class="pad">No submissions here yet.</p>}
          {data.items.map((item) => (
            <a class="pad review-item" key={item.id} href={'#mods/inspect/' + item.id}>
              <div>
                <h4>
                  {item.name} · v{item.version}
                </h4>
                <small>
                  {item.author} · {modSize(item.bytes)} · {date(item.created)}
                </small>
              </div>
              <span class={'review-status ' + (item.inactive ? 'inactive' : item.status)}>
                {item.inactive ? 'Inactive' : item.status}
              </span>
              <ArrowRight />
            </a>
          ))}
        </div>
      )}
      <div class="row">
        {page > 0 && (
          <a href={link + (page - 1)} class="line-link">
            <ArrowLeft />
            Previous
          </a>
        )}
        {data?.more && (
          <a href={link + (page + 1)} class="line-link">
            Next
            <ArrowRight />
          </a>
        )}
      </div>
    </div>
  )
}

// Inspect only submitted text and rebuilt PNGs and PCM. Never render Markdown
// as HTML, import the script, create a preview game, or fetch author URLs.
function inspect(data?: SubmissionDetail) {
  if (!data?.payload) return
  const bytes = new TextEncoder().encode(data.payload)
  if (bytes.length !== data.bytes || digestMod(bytes) !== data.sha256) return
  const { cover, screenshots, script, art, sounds, readme, license, ...blueprint } = JSON.parse(
    data.payload,
  ) as ModPack
  if (
    blueprint.id !== data.slug ||
    blueprint.version !== data.version ||
    blueprint.author !== data.author ||
    blueprint.name !== data.name
  )
    return
  return {
    cover,
    screenshots,
    script,
    art,
    sounds,
    readme,
    license,
    blueprint: JSON.stringify(blueprint, null, 2),
  }
}

export function Inspect({ id, reviewer }: { id: string; reviewer: boolean }) {
  const path = 'community/mods?submission=' + id
  const { data, state, refresh, run, set, busy } = useCommunity<SubmissionDetail>('mods?submission=' + id)
  const [decision, ask] = useState<ReviewAction>()
  const [note, write] = useState('')
  const pack = useMemo(() => inspect(data), [data])
  const actions: ReviewAction[] = []
  if (data?.mine && data.status === 'pending') actions.push('withdraw')
  else if (reviewer && data && !data.mine) {
    if (data.status === 'pending') {
      if (pack) actions.push('approve')
      actions.push('reject')
    }
    if (data.status === 'approved') actions.push('revoke')
  }
  const message = decision === 'reject' || decision === 'revoke'
  function confirm() {
    if (!data || !decision || !actions.includes(decision)) return
    void run(
      async () => {
        await request('community/mods', { op: decision, id, sha256: data.sha256, note: note.trim() })
        return request<SubmissionDetail>(path)
      },
      (record) => {
        set(record)
        ask(undefined)
        write('')
        window.scrollTo(0, 0)
      },
    )
  }
  const back = data?.mine || !reviewer ? 'mine' : data?.status === 'approved' ? 'published' : 'queue'
  return (
    <div class="stack">
      <div class="row">
        <a class="line-link" href={'#mods/' + back}>
          <ArrowLeft />
          {names[back]}
        </a>
        {refresh}
      </div>
      {state}
      {data && (
        <>
          <div class="panel pad stack review-header">
            <div class="row">
              <h2>
                {data.name} · v{data.version}
              </h2>
              <span role="status" class={'review-status ' + data.status}>
                {data.status}
              </span>
            </div>
            <p>
              Submitted by {data.author} · {date(data.created)} · {modSize(data.bytes)}
            </p>
            <small>
              SHA-256 <code>{data.sha256}</code>
            </small>
            {data.status === 'pending' && data.mine && (
              <p>
                Only you and authorized reviewers can see this version. A different reviewer must approve it.
              </p>
            )}
            {data.reviewer && (
              <p>
                Reviewed by {data.reviewer} · {date(data.updated)}
              </p>
            )}
            {data.note && <p class="market-summary">{data.note}</p>}
            {data.inactive ? (
              <p class="error-text" role="alert">
                This release is inactive. {data.inactive}
              </p>
            ) : (
              data.status === 'approved' && (
                <a class="line-link" href={'#mods/view/' + data.slug}>
                  View published mod <ArrowRight />
                </a>
              )
            )}
          </div>
          {!pack ? (
            <p class="error-text">
              {data.payload
                ? 'This file failed its integrity check. Approval is blocked.'
                : 'The archived package has expired.'}
            </p>
          ) : (
            <article class="panel review-files">
              {(pack.cover || pack.art?.length) && (
                <section class="pad stack">
                  <h3>Artwork</h3>
                  <div class="review-art">
                    {pack.cover && (
                      <figure>
                        <img src={'data:image/png;base64,' + pack.cover} alt="Mod cover" />
                        <figcaption>Cover</figcaption>
                      </figure>
                    )}
                    {pack.screenshots?.map((image, index) => (
                      <figure key={index}>
                        <img src={'data:image/png;base64,' + image} alt={'Screenshot ' + (index + 1)} />
                        <figcaption>Screenshot {index + 1}</figcaption>
                      </figure>
                    ))}
                    {pack.art?.map((print) => (
                      <figure key={print.flag}>
                        <img src={'data:image/png;base64,' + print.image} alt={print.flag + ' flag art'} />
                        <figcaption>{print.flag}</figcaption>
                      </figure>
                    ))}
                  </div>
                </section>
              )}
              {pack.sounds && (
                <section class="pad stack">
                  <h3>Sound effects</h3>
                  {pack.sounds.map(({ flag, event, wave }) => (
                    <div key={flag + event} class="row">
                      <span>
                        {flag} · {event}
                      </span>
                      <audio
                        aria-label={flag + ' ' + event}
                        controls
                        preload="none"
                        src={'data:audio/wav;base64,' + wave}
                      />
                    </div>
                  ))}
                </section>
              )}
              {pack.script && (
                <section class="pad stack">
                  <h3>Gameplay script</h3>
                  <pre>
                    <code>{pack.script}</code>
                  </pre>
                </section>
              )}
              <section class="pad stack">
                <h3>Manifest and blueprints</h3>
                <pre>
                  <code>{pack.blueprint}</code>
                </pre>
              </section>
              {pack.readme && (
                <section class="pad stack">
                  <h3>Readme</h3>
                  <pre>{pack.readme}</pre>
                </section>
              )}
              {pack.license && (
                <section class="pad stack">
                  <h3>License</h3>
                  <pre>{pack.license}</pre>
                </section>
              )}
            </article>
          )}
          {actions.length > 0 && (
            <div class="panel pad stack">
              {decision && actions.includes(decision) ? (
                <>
                  <h3>
                    {labels[decision]} {data.name} v{data.version}?
                  </h3>
                  {decision === 'approve' && (
                    <p>
                      This exact package will be available for free in the public Mod Bank. It will replace
                      any previous release.
                    </p>
                  )}
                  {decision === 'revoke' && (
                    <p>This will remove the listing and block new downloads and joins with this version.</p>
                  )}
                  {decision === 'withdraw' && (
                    <p>
                      This removes the version from the review queue. Change your package before submitting
                      again.
                    </p>
                  )}
                  {decision !== 'withdraw' && (
                    <label class="form-label">
                      Note to the author{message ? ' (required)' : ' (optional)'}
                      <input
                        value={note}
                        maxLength={480}
                        required={message}
                        onInput={(e) => write(e.currentTarget.value)}
                      />
                    </label>
                  )}
                  <div class="row">
                    <button
                      class="secondary"
                      disabled={busy}
                      onClick={() => {
                        ask(undefined)
                        write('')
                      }}
                    >
                      Cancel
                    </button>
                    <button class="primary" disabled={busy || (message && !note.trim())} onClick={confirm}>
                      Confirm {labels[decision].toLowerCase()}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {!data.mine && data.status === 'pending' && (
                    <p>
                      Check the author’s rights, description, artwork, sound, code, settings and gameplay
                      impact before publishing.
                    </p>
                  )}
                  <div class="row">
                    {actions.map((op) => (
                      <button
                        key={op}
                        class={op === 'approve' ? 'primary' : 'secondary'}
                        disabled={busy}
                        onClick={() => ask(op)}
                      >
                        {labels[op]}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

export function Reviewers() {
  const { data, busy, state, refresh, run, set } = useCommunity<ReviewerList>('mods?view=reviewers')
  const [name, edit] = useState('')
  const [action, ask] = useState<{ name: string; grant: boolean }>()
  function confirm() {
    if (!action) return
    void run(
      () => request<ReviewerList>('community/mods', { op: 'reviewer', ...action }),
      (updated) => {
        set(updated)
        ask(undefined)
        edit('')
      },
    )
  }
  return (
    <div class="stack">
      <div class="row">
        <h2>Mod reviewers</h2>
        {refresh}
      </div>
      <p>
        Reviewers can inspect, publish, reject and revoke other authors’ packages. This role grants no access
        to site administration.
      </p>
      {state}
      {data && (
        <div class="panel">
          {data.reviewers.map((item) => (
            <div key={item.name} class="pad row">
              <ShieldCheck />
              <b>{item.name}</b>
              <small>Added {date(item.added)}</small>
              <button
                class="secondary"
                disabled={!!action || busy}
                onClick={() => ask({ name: item.name, grant: false })}
              >
                Remove reviewer
              </button>
            </div>
          ))}
          {action ? (
            <div class="pad stack">
              <h3>
                {action.grant ? 'Grant review access to ' : 'Remove review access from '}
                {action.name}?
              </h3>
              <div class="row">
                <button class="secondary" disabled={busy} onClick={() => ask(undefined)}>
                  Cancel
                </button>
                <button class="primary" disabled={busy} onClick={confirm}>
                  {action.grant ? 'Grant access' : 'Confirm removal'}
                </button>
              </div>
            </div>
          ) : (
            <form
              class="pad stack"
              onSubmit={(e) => {
                e.preventDefault()
                if (name.trim()) ask({ name: name.trim(), grant: true })
              }}
            >
              <label class="form-label">
                Verified pilot name
                <input maxLength={16} required value={name} onInput={(e) => edit(e.currentTarget.value)} />
              </label>
              <div>
                <button class="primary" disabled={busy || !name.trim()}>
                  <UserPlus />
                  Add reviewer
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  )
}
