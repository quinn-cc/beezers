import { useState } from 'preact/hooks'
import { ShieldCheck, ShieldMinus, UserPlus } from 'lucide-preact'
import type { AdminList } from '../shared/community.js'
import { request } from '../client/ui/account.js'
import { useCommunity } from './api.js'
import { IssueReaders } from './issues.js'

export function Admins() {
  const { data, set, refresh, busy, state, run } = useCommunity<AdminList>('admins')
  const [name, edit] = useState('')
  const [action, ask] = useState<{ name: string; grant: boolean }>()
  const [notice, announce] = useState('')
  const confirm = () => {
    if (!action) return
    void run(
      () => request<AdminList>('community/admins', action),
      (result) => {
        set(result)
        ask(undefined)
        announce(
          action.grant
            ? action.name + ' can now moderate Beezers.'
            : action.name + ' no longer has site admin access.',
        )
        edit('')
      },
    )
  }
  return (
    <div class="stack">
      <div class="title">
        <h2>Site administrators</h2>
        {refresh}
      </div>
      <p>
        Site admins can read{' '}
        <a class="line-link" href="#issues">
          private issue reports
        </a>
        , moderate the forums and run commands in the official public arenas. Private hosts manage their own{' '}
        <a class="line-link" href="#groups">
          permission groups
        </a>
        .
      </p>
      {data && (
        <section class="panel">
          <div class="pad row">
            <ShieldCheck />
            <strong>@{data.owner}</strong>
            <span class="muted">Owner</span>
          </div>
          {data.admins.map((admin) => (
            <div class="pad row" key={admin.name}>
              <ShieldCheck />
              <strong>@{admin.name}</strong>
              <button
                class="secondary"
                disabled={busy || !!action}
                onClick={() => {
                  ask({ name: admin.name, grant: false })
                  announce('')
                }}
              >
                <ShieldMinus /> Remove access
              </button>
            </div>
          ))}
          <form
            class="pad stack"
            onSubmit={(e) => {
              e.preventDefault()
              if (name.trim() && !action) {
                ask({ name: name.trim(), grant: true })
                announce('')
              }
            }}
          >
            <label>
              Verified pilot name
              <input
                value={name}
                disabled={!!action}
                maxLength={16}
                onInput={(e) => edit(e.currentTarget.value)}
              />
            </label>
            {!action && (
              <button type="submit" class="primary" disabled={busy || !name.trim()}>
                <UserPlus /> Add admin
              </button>
            )}
          </form>
          {action && (
            <div class="pad stack" role="group" aria-label="Confirm admin change">
              <strong>
                {action.grant ? 'Grant site admin access to ' : 'Remove site admin access from '}
                {action.name}?
              </strong>
              <div class="row">
                <button class="secondary" disabled={busy} onClick={() => ask(undefined)}>
                  Cancel
                </button>
                <button class="primary" disabled={busy} onClick={confirm}>
                  {action.grant ? 'Grant access' : 'Confirm removal'}
                </button>
              </div>
            </div>
          )}
        </section>
      )}
      {notice && <p role="status">{notice}</p>}
      {state}
      <IssueReaders />
    </div>
  )
}
