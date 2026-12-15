import { useEffect, useState } from 'preact/hooks'
import {
  BadgeCheck,
  ChevronRight,
  Mail,
  Plus,
  Server,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-preact'
import type { GroupItem, GroupLink, GroupRole } from '../shared/community.js'
import { request } from '../client/ui/account.js'
import { useCommunity } from './api.js'

type Edit = (action: object, after?: (groups: GroupItem[]) => void) => void
export function Groups({ user, selected, create }: { user: string; selected: string; create: boolean }) {
  const { run, data, set, busy, state, refresh } = useCommunity<GroupItem[]>('groups')
  const edit: Edit = (action, after) =>
    void run(
      () => request<GroupItem[]>('community/groups', action),
      (items) => {
        set(items)
        after?.(items)
      },
    )
  const groups = data?.slice().sort((a, b) => Number(!!b.invitations.length) - Number(!!a.invitations.length))
  const item = groups?.find((g) => g.id === selected) ?? groups?.[0]
  const newGroup = create || !item
  return (
    <>
      <div class="title">
        <h2>My groups</h2>
        {refresh}
        <a href="#groups/new" class="primary">
          <Plus />
          New group
        </a>
      </div>
      {state}
      {data && (
        <div class="layout">
          <aside class="panel">
            {groups?.length ? (
              groups.map((g) => (
                <a
                  class="roster"
                  href={'#groups/' + g.id}
                  key={g.id}
                  aria-current={item === g && !newGroup ? 'page' : undefined}
                >
                  {g.invitations.length ? <Mail /> : g.role === 'admin' ? <ShieldCheck /> : <Users />}
                  <div>
                    <strong>{g.name}</strong>
                    <small>
                      {g.invitations.length
                        ? 'Invitation from ' + g.owner
                        : g.owner === user
                          ? 'You own this group'
                          : g.owner + ' · ' + (g.shared ? 'Shared with you' : 'Member')}
                    </small>
                  </div>
                  <ChevronRight />
                </a>
              ))
            ) : (
              <div class="pad guide">
                <Users />
                <h3>Play together</h3>
                <p>
                  Invite registered pilots to a group. You can also let another host use your group in their
                  matches.
                </p>
                <p>New invitations appear here.</p>
              </div>
            )}
          </aside>
          <section class="panel" aria-busy={busy}>
            {newGroup ? (
              <Create user={user} edit={edit} busy={busy} />
            ) : (
              <Group key={item.id} user={user} item={item} edit={edit} busy={busy} />
            )}
          </section>
        </div>
      )}
    </>
  )
}
function Create({ user, edit, busy }: { user: string; edit: Edit; busy: boolean }) {
  const [name, setName] = useState('')
  const [role, setRole] = useState<GroupRole>('player')
  return (
    <form
      class="pad stack"
      onSubmit={(e) => {
        e.preventDefault()
        edit({ action: 'create', name, role }, (list) => {
          const item = list.find((g) => g.owner === user && g.name === name.trim())
          if (item) location.hash = 'groups/' + item.id
        })
      }}
    >
      <h3>Create a group</h3>
      <label class="form-label">
        Group name
        <input
          value={name}
          required
          minLength={2}
          maxLength={36}
          onInput={(e) => setName(e.currentTarget.value)}
          placeholder="Friday night pilots"
        />
      </label>
      <fieldset class="stack">
        <legend>Group type</legend>
        <label class="option">
          <input type="radio" name="role" checked={role === 'player'} onChange={() => setRole('player')} />
          <span>
            <strong>Players</strong>
            <small>Invite members and reserve matches for them.</small>
          </span>
        </label>
        <label class="option">
          <input type="radio" name="role" checked={role === 'admin'} onChange={() => setRole('admin')} />
          <span>
            <strong>Admins</strong>
            <small>Members get admin commands in matches that have this group enabled.</small>
          </span>
        </label>
      </fieldset>
      <div class="row">
        <button class="primary" disabled={busy || !name.trim()}>
          <Plus />
          Create group
        </button>
      </div>
    </form>
  )
}
function Group({ user, item: g, edit, busy }: { user: string; item: GroupItem; edit: Edit; busy: boolean }) {
  const owner = user === g.owner,
    admin = g.role === 'admin'
  const [saving, preview] = useState<{ enabled: boolean; restrict: boolean }>()
  useEffect(() => {
    if (!busy) preview(undefined)
  }, [busy])
  const displayed = saving ?? g
  const [name, setName] = useState('')
  const [link, setLink] = useState<GroupLink>('member')
  const update: Edit = (cmd, done) => edit({ group: g.id, ...cmd }, done)
  const remove = (name: string, link: GroupLink) => {
    const action =
      name === user
        ? link === 'operator'
          ? 'Stop using this group'
          : 'Leave this group'
        : 'Remove ' + name + (link === 'operator' ? ' as a host' : ' from this group')
    if (confirm(action + '?')) update({ action: 'remove', link, name })
  }
  const access = (input: HTMLInputElement, enabled: boolean, restrict: boolean) => {
    if (
      enabled &&
      !g.enabled &&
      admin &&
      !confirm(
        'Give every current and future member of ' + g.name + ' admin commands in your hosted matches?',
      )
    ) {
      input.checked = false
      return
    }
    preview({ enabled, restrict })
    update({ action: 'use', enabled, restrict })
  }
  const allowed = g.member || g.shared
  return (
    <>
      <div class="pad stack">
        <div class="group-title">
          <div class="glyph">{admin ? <ShieldCheck /> : <Users />}</div>
          <div>
            <h3>{g.name}</h3>
            <p>
              {admin ? 'Admin group' : 'Player group'} · Owned by {g.owner}
            </p>
          </div>
        </div>
        {g.invitations.map((link) => (
          <div key={link} class="invite stack">
            <p>
              {g.owner}{' '}
              {link === 'member'
                ? 'invited you to join this group.'
                : 'shared this group with you as a host. You can enable it after accepting.'}
            </p>
            {link === 'operator' && admin && (
              <p>Enabling this group would give admins chosen by {g.owner} control of your matches.</p>
            )}
            <div class="row">
              {[true, false].map((accept) => (
                <button
                  key={String(accept)}
                  class={accept ? 'primary' : 'secondary'}
                  disabled={busy}
                  onClick={() => update({ action: 'answer', accept, link })}
                >
                  {accept ? 'Accept' : 'Decline'} {link === 'member' ? 'invitation' : 'share'}
                </button>
              ))}
            </div>
          </div>
        ))}
        {g.shared && (
          <div class="stack settings">
            <h4>
              <Server />
              Matches I host
            </h4>
            <label class="option">
              <input
                type="checkbox"
                disabled={busy}
                checked={displayed.enabled}
                onChange={(e) => access(e.currentTarget, e.currentTarget.checked, false)}
              />
              <span>
                <strong>Enable group</strong>
                <small>
                  {admin
                    ? 'All members can run admin commands in my hosted matches.'
                    : 'Use this group to manage who can join my matches.'}
                </small>
              </span>
            </label>
            <label class="option">
              <input
                type="checkbox"
                disabled={busy || !g.enabled}
                checked={displayed.restrict}
                onChange={(e) => access(e.currentTarget, true, e.currentTarget.checked)}
              />
              <span>
                <strong>Restrict access</strong>
                <small>
                  Only admins and members of at least one restricted group may join my hosted matches.
                </small>
              </span>
            </label>
          </div>
        )}
      </div>
      {owner && (
        <form
          class="pad stack invite-form"
          onSubmit={(e) => {
            e.preventDefault()
            update({ action: 'invite', name, link }, () => setName(''))
          }}
        >
          <h4>
            <UserPlus />
            Invite a pilot
          </h4>
          <div class="fields">
            <label class="form-label">
              Pilot name
              <input
                required
                minLength={3}
                maxLength={16}
                value={name}
                onInput={(e) => setName(e.currentTarget.value)}
              />
            </label>
            <label class="form-label">
              Access
              <select value={link} onChange={(e) => setLink(e.currentTarget.value as GroupLink)}>
                <option value="member">Join as a member</option>
                <option value="operator">Share with a host</option>
              </select>
            </label>
            <button class="primary" disabled={busy || !name.trim()}>
              Send invite
            </button>
          </div>
          <p>
            {link === 'operator'
              ? 'Hosts can grant this group access to their matches. You keep control of the roster.'
              : admin
                ? 'Accepted members get admin commands wherever the group is enabled.'
                : 'The player must accept before becoming a member.'}
          </p>
        </form>
      )}
      {allowed && (
        <div class="pad stack">
          <h4>
            <Users />
            Members{owner ? ' and shared hosts' : ''}
          </h4>
          <div class="people">
            {g.players
              .filter((p) => p.name !== g.owner || p.link === 'member')
              .map((p) => (
                <div class="person" key={p.link + p.name}>
                  <strong>{p.name}</strong>
                  <small>
                    {p.name === g.owner ? 'Owner' : p.link === 'member' ? 'Member' : 'Shared host'}
                  </small>
                  {p.accepted ? <BadgeCheck aria-label="Active" /> : <small class="gold">Pending</small>}
                  {owner && p.name !== user && (
                    <button class="link" disabled={busy} onClick={() => remove(p.name, p.link)}>
                      {p.accepted ? 'Remove' : 'Cancel invite'}
                    </button>
                  )}
                </div>
              ))}
          </div>
          <div class="row">
            {owner ? (
              <button
                class="link danger"
                disabled={busy}
                onClick={() => {
                  if (confirm('Delete ' + g.name + ' and revoke all access through this group?'))
                    update({ action: 'delete' }, () => {
                      location.hash = 'groups'
                    })
                }}
              >
                <Trash2 />
                Delete group
              </button>
            ) : (
              <>
                {g.member && (
                  <button class="link" disabled={busy} onClick={() => remove(user, 'member')}>
                    Leave group
                  </button>
                )}
                {g.shared && (
                  <button class="link" disabled={busy} onClick={() => remove(user, 'operator')}>
                    Remove shared group
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}
