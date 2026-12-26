import { tr } from '../i18n.js'
import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'
import {
  ArrowLeft,
  ChevronDown,
  SlidersHorizontal,
  RotateCw,
  Search,
  X,
  type LucideIcon,
} from 'lucide-preact'
import type { PopupProps } from './common.js'
import './directory.css'

export function DirectoryScreen({
  title,
  extra,
  close,
  sidebar,
  children,
  actions,
  section,
  split,
}: PopupProps & {
  title: string
  extra: string
  sidebar?: ComponentChildren
  children: ComponentChildren
  actions?: ComponentChildren
  section?: string
  split?: boolean
}) {
  const view = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    view.current?.focus({ preventScroll: true })
  }, [])
  return (
    <main ref={view} class={'directory ' + extra} aria-label={title} tabIndex={-1}>
      <header class="directory-heading">
        <button data-ui-sound="drop" class="secondary compact" onClick={close} aria-label={tr('Back')}>
          <ArrowLeft /> <span>{tr('Back')}</span>
        </button>
        <h1>{title}</h1>
        <div class="directory-actions">{actions}</div>
      </header>
      <div class={'directory-layout' + (sidebar ? ' has-sidebar' : '')}>
        {sidebar}
        {split ? (
          children
        ) : (
          <div key={section} class="directory-scroll">
            <div class="directory-content">{children}</div>
          </div>
        )}
      </div>
    </main>
  )
}

// The list and the detail region always occupy their own tracks. Only the
// selected article is mounted, including its art and any install checks.
export function DirectoryBrowser({
  source,
  label,
  placeholder,
  query,
  change,
  refresh,
  count,
  checking,
  selected,
  detail,
  icon: Icon,
  hint,
  children,
  footer,
}: {
  source: string
  label: 'servers' | 'mods'
  placeholder: string
  query: string
  change: (text: string) => void
  refresh: () => void
  count: number
  checking?: boolean
  selected?: string
  detail?: ComponentChildren
  icon: LucideIcon
  hint: string
  children: ComponentChildren
  footer?: ComponentChildren
}) {
  const list = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const kind = label === 'servers' ? 'world' : 'mod'
  useLayoutEffect(() => {
    const el = list.current
    if (!el) return
    const row = el.querySelector('[aria-pressed=true]')
    if (!row) {
      el.scrollTop = 0
      return
    }
    // A desktop resize or phone rotation can move the active row below the
    // fold even though the selection and the results haven't changed.
    const reveal = () => row.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(el)
    return () => observer.disconnect()
  }, [selected, query])
  return (
    <div class="directory-browser">
      <section class="directory-index" aria-label={source}>
        <div class="directory-source">
          <h2>{source}</h2>
          <span role="status" aria-label={count + ' ' + tr(label)}>
            {count}
          </span>
          <button
            class="link"
            disabled={checking}
            aria-label={tr('Refresh')}
            title={tr('Refresh')}
            onClick={refresh}
          >
            <RotateCw />
          </button>
        </div>
        <div class="directory-search">
          <Search aria-hidden="true" />
          <input
            type="search"
            ref={field}
            aria-label={label === 'servers' ? tr('Search servers') : tr('Search mods')}
            placeholder={placeholder}
            value={query}
            maxLength={160}
            autoComplete="off"
            spellcheck={false}
            onInput={(e) => change(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.isComposing || (e.key !== 'ArrowDown' && e.key !== 'Enter')) return
              const first = list.current?.querySelector<HTMLButtonElement>('.directory-row')
              if (!first) return
              e.preventDefault()
              first.focus()
              if (e.key === 'Enter') first.click()
            }}
          />
          {query && (
            <button
              type="button"
              aria-label={tr('Clear search')}
              onClick={() => {
                change('')
                field.current?.focus()
              }}
            >
              <X />
            </button>
          )}
        </div>
        <div
          ref={list}
          class="directory-rows"
          onKeyDown={(e) => {
            if (!(e.target instanceof HTMLButtonElement) || !e.target.matches('.directory-row')) return
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
            e.preventDefault()
            const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('.directory-row'))
            const index = rows.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1)
            if (index < 0) field.current?.focus()
            else rows[index]?.focus()
          }}
        >
          <div>{children}</div>
          {footer && <div class="directory-footer">{footer}</div>}
        </div>
      </section>
      <section
        class="directory-detail"
        id="directory-detail"
        aria-label={kind === 'world' ? tr('World details') : tr('Mod details')}
      >
        {detail || (
          <div class="directory-prompt">
            <Icon aria-hidden="true" />
            <h2>{kind === 'world' ? tr('Select a world') : tr('Select a mod')}</h2>
            <p>{hint}</p>
          </div>
        )}
      </section>
    </div>
  )
}

export function SettingsDetails({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <details class="settings-details">
      <summary>
        <SlidersHorizontal aria-hidden="true" />
        {title}
        <ChevronDown aria-hidden="true" />
      </summary>
      <dl class="room-settings">{children}</dl>
    </details>
  )
}
