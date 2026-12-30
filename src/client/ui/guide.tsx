import { language, quantity, tr } from '../i18n.js'
import { keyName } from '../bindings.js'
import { wantsTouch } from '../profile.js'
import { useState, useMemo, useRef, useLayoutEffect } from 'preact/hooks'
import { Play, Search, X } from 'lucide-preact'
import { activeGroups, flagGroup, flagGroups, flagLimits, type FlagGroup } from '../../shared/flag-guide.js'
import { Picker, Popup, type PopupProps } from './common.js'
import { joinPrefs } from '../join.js'
import type { MenuProps } from './home.js'
import { FlagArt } from './flag-art.js'

type Kind = FlagGroup | 'all'
const tips: Record<Kind, string> = {
  all: 'Most maps allow one flag. Apocalypse allows two.',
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
  const query = search.toLocaleLowerCase(language).trim()
  const scroll = useRef<HTMLDivElement>(null)
  const { list, pack } = useMemo(() => {
    const all = Object.values(c.flags)
    const list: [Kind, string][] = [['all', tr('All')]]
    for (const key of activeGroups(all)) list.push([key, flagGroups[key]])
    const pack = all
      .sort((a, b) => tr(a.name).localeCompare(tr(b.name), language))
      .map((f) => {
        const family = flagGroup(f)
        const [limit, ...more] = flagLimits(f, (n, noun) =>
          noun === 'hit'
            ? quantity(n, '{count} hit', '{count} hits')
            : quantity(n, '{count} use', '{count} uses'),
        )
        return {
          f,
          family,
          limit,
          extra: more.join(' · '),
          keywords: [
            f.name,
            tr(f.name),
            f.code,
            f.description,
            tr(f.description),
            tr(flagGroups[family]),
            f.family,
            family,
            f.shot.kind,
            f.shot.effect,
          ]
            .join(' ')
            .toLocaleLowerCase(language),
        }
      })
    return { list, pack }
  }, [c.flags, language])
  const flags = pack.filter(
    ({ family, keywords }) => (filter === 'all' || family === filter) && (!query || keywords.includes(query)),
  )
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
  }, [query, filter])
  return (
    <Popup
      title={tr('Flag guide')}
      tag={quantity(pack.length, '{count} power', '{count} powers')}
      close={close}
      wide
      extra="guide"
    >
      <div class="guide-top stack tight">
        <div class="search-field">
          <Search />
          <input
            type="search"
            placeholder={tr('Name, code or effect')}
            aria-label={tr('Search flags')}
            value={search}
            onInput={(e) => find(e.currentTarget.value)}
            autoComplete="off"
          />
          {search && (
            <button aria-label={tr('Clear search')} onClick={() => find('')}>
              <X />
            </button>
          )}
        </div>
        {list.length > 2 && (
          <Picker options={list} label={tr('Flag family')} value={filter} change={setFilter} />
        )}
        <p>
          {tr(tips[filter])}{' '}
          {filter === 'all' &&
            (wantsTouch(p)
              ? tr('Tap × to drop a flag. In practice, tap Refill to get it back.')
              : tr('Use {drop} or middle click to drop it. In practice, press {refill} to get it back.', {
                  drop: keyName(p.bindings, 'drop'),
                  refill: keyName(p.bindings, 'refill'),
                }))}
        </p>
      </div>
      <div class="guide-list" ref={scroll}>
        {flags.map(({ f, family, limit, extra }) => {
          const image = c.art?.[f.id]
          return (
            <article key={f.id} style={{ '--flag': f.color }}>
              <div class="power-header">
                <span class="cloth">{f.code}</span>
                <b>{tr(f.name)}</b>
                <strong>{tr(limit)}</strong>
              </div>
              <p>{tr(f.description)}</p>
              <div class="guide-bottom">
                {image && <FlagArt image={image} />}
                <div class="family">
                  <span>{tr(flagGroups[family])}</span>
                  {extra.length > 0 && <span>{extra}</span>}
                </div>
                <button
                  aria-label={tr('Test drive {name}', { name: tr(f.name) })}
                  onClick={() => launch({ ...joinPrefs(p, c), action: 'practice', flag: f.id })}
                >
                  <Play fill="currentColor" />
                  {tr('Test drive')}
                </button>
              </div>
            </article>
          )
        })}
        {!flags.length && (
          <div class="empty-state">
            <h3>{tr('No flags found')}</h3>
            <button
              class="secondary compact"
              onClick={() => {
                find('')
                setFilter('all')
              }}
            >
              {tr('Clear filters')}
            </button>
          </div>
        )}
      </div>
    </Popup>
  )
}
