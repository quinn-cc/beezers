import { keyName } from '../bindings.js'
import { wantsTouch } from '../profile.js'
import { useState } from 'preact/hooks'
import { Play, Search, X } from 'lucide-preact'
import {
  activeGroups,
  countLabel,
  flagGroup,
  flagGroups,
  flagLimits,
  type FlagGroup,
} from '../../shared/flag-guide.js'
import { Picker, Popup, type PopupProps } from './common.js'
import { joinPrefs, type MenuProps } from './home.js'

type Kind = FlagGroup | 'all'
const tips: Record<Kind, string> = {
  all: 'Carry one flag at a time.',
  drive: 'Change how you jump, turn and travel. Try driving onto a ramp.',
  shot: 'Change the range, speed or behavior of a shot. Each slot reloads separately.',
  guard: 'These flags change how your tank handles hits and collisions.',
  signal: 'These flags affect visibility, radar or the flags other drivers carry.',
  squall: 'Read the effect on each card before you try it.',
  sticky: 'You can’t drop these flags. Defeat a rival, respawn or let the timer run out if there is one.',
}
export function Guide({ prefs: p, catalog: c, close, launch }: MenuProps & PopupProps) {
  const [filter, setFilter] = useState<Kind>('all')
  const [search, find] = useState('')
  const query = search.toLocaleLowerCase().trim()
  const pack = Object.values(c.flags)
  const list: [Kind, string][] = [['all', 'All']]
  for (const key of activeGroups(pack)) list.push([key, flagGroups[key]])
  const flags = pack
    .filter((f) => filter === 'all' || flagGroup(f) === filter)
    .filter((f) =>
      [f.name, f.code, f.description, f.family, flagGroup(f), f.shot.kind, f.shot.effect]
        .join(' ')
        .toLocaleLowerCase()
        .includes(query),
    )
    .sort((a, b) => a.name.localeCompare(b.name))
  return (
    <Popup title="Flag guide" tag={countLabel(pack.length, 'power')} close={close} wide extra="guide">
      <div class="guide-top stack tight">
        <div class="search-field">
          <Search />
          <input
            type="search"
            placeholder="Name, code or effect"
            aria-label="Search flags"
            value={search}
            onInput={(e) => find(e.currentTarget.value)}
            autoComplete="off"
          />
          {search && (
            <button aria-label="Clear search" onClick={() => find('')}>
              <X />
            </button>
          )}
        </div>
        {list.length > 2 && <Picker options={list} label="Flag family" value={filter} change={setFilter} />}
        <p>
          {tips[filter]}
          {filter === 'all' &&
            (wantsTouch(p)
              ? ' Tap × to drop a flag. In practice, tap Refill to get it back.'
              : ' Use ' +
                keyName(p.bindings, 'drop') +
                ' or middle click to drop it. In practice, press ' +
                keyName(p.bindings, 'refill') +
                ' to get it back.')}
        </p>
      </div>
      <div class="guide-list" key={search + filter}>
        {flags.map((f) => {
          const [limit, ...extra] = flagLimits(f)
          return (
            <article key={f.id} style={{ '--flag': f.color }}>
              <div class="power-header">
                <span class="cloth">{f.code}</span>
                <b>{f.name}</b>
                <strong>{limit}</strong>
              </div>
              <p>{f.description}</p>
              <div class="guide-bottom">
                <div class="family">
                  <span>{flagGroups[flagGroup(f)]}</span>
                  {extra.length > 0 && <span>{extra.join(' · ')}</span>}
                </div>
                <button
                  aria-label={'Test drive ' + f.name}
                  onClick={() => launch({ ...joinPrefs(p, c), action: 'practice', flag: f.id })}
                >
                  <Play fill="currentColor" />
                  Test drive
                </button>
              </div>
            </article>
          )
        })}
        {!flags.length && (
          <div class="empty-state">
            <h3>No flags found</h3>
            <button
              class="secondary compact"
              onClick={() => {
                find('')
                setFilter('all')
              }}
            >
              Clear filters
            </button>
          </div>
        )}
      </div>
    </Popup>
  )
}
