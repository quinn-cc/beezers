import { quantity, tr } from '../i18n.js'
import { menuDismissed } from './menu-sounds.js'
import { useLayoutEffect, useRef } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { Check, ChevronLeft, ChevronRight, X } from 'lucide-preact'
import { crests } from '../render/pennant.js'
import { paletteFor, type Badge } from '../../shared/types.js'
import type { Catalog, Model, Team, Rules } from '../../shared/content.js'

export interface PopupProps {
  close: () => void
}
export function Close({ close }: PopupProps) {
  return (
    <button data-ui-sound="drop" class="icon close" onClick={close} aria-label={tr('Close')}>
      <X />
    </button>
  )
}
export function Popup({
  title,
  children,
  close,
  wide = false,
  tag,
  extra = '',
  overField = false,
  actions,
}: PopupProps & {
  title: string
  children: ComponentChildren
  wide?: boolean
  tag?: string
  extra?: string
  overField?: boolean
  actions?: ComponentChildren
}) {
  const box = useRef<HTMLDivElement>(null)
  // Establish dialog focus before the browser can accept typing. A passive
  // effect can steal a user's selection midway through replacing a name.
  useLayoutEffect(() => {
    const old = document.activeElement
    const node = box.current
    if (!node?.contains(old)) node?.focus({ preventScroll: true })
    function tab(e: KeyboardEvent) {
      if (e.key !== 'Tab' || !node) return
      const els = node.querySelectorAll<HTMLElement>(
        'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary,[href]',
      )
      const first = els[0],
        last = els[els.length - 1]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === node)) {
        e.preventDefault()
        last?.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first?.focus()
      }
    }
    window.addEventListener('keydown', tab)
    return () => {
      window.removeEventListener('keydown', tab)
      if (old instanceof HTMLElement && old.isConnected && !node?.contains(old))
        old.focus({ preventScroll: true })
    }
  }, [])
  return (
    <div
      class={overField ? 'scrim over-field' : 'scrim'}
      onPointerDown={(e) => {
        if (!overField && e.target === e.currentTarget) {
          close()
          menuDismissed()
        }
      }}
    >
      <div
        class={'popup ' + (wide ? 'wide ' : '') + extra}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={box}
      >
        <div class="pop-head">
          <h2>{title}</h2>
          {tag && <span class="pill">{tag}</span>}
          {actions}
          <Close close={close} />
        </div>
        <div class="pop-body">{children}</div>
      </div>
    </div>
  )
}
export function PilotMark({ badge }: { badge?: Badge }) {
  const label = badge === '@' ? tr('Admin') : badge === '+' ? tr('Registered') : undefined
  return (
    <strong class="pilot-mark" title={label} aria-label={label} aria-hidden={label ? undefined : true}>
      {badge}
    </strong>
  )
}
export function Emblem({ team, catalog }: { team: Team; catalog: Catalog }) {
  const colors = paletteFor(catalog, team.id)
  return (
    <svg class="emblem" aria-hidden="true" viewBox="0 0 100 100">
      <path d="M5 6H95L90 64L50 96L10 64Z" fill={colors.deep} />
      <path d="M8 6H92L85 58L50 86L15 58Z" fill={colors.body} />
      <path d="M20 14H82L79 19H20Z" fill={colors.light} />
      <path transform="translate(23 21) scale(.54)" d={crests[team.symbol]} fill="#fffaeb" />
    </svg>
  )
}
export function Picker<T extends string>({
  label,
  options,
  value,
  change,
}: {
  label: string
  options: readonly (readonly [T, string])[]
  value: T
  change: (v: T) => void
}) {
  return (
    <div class="selector" role="group" aria-label={label}>
      {options.map(([k, name]) => (
        <button
          type="button"
          key={k}
          onClick={() => change(k)}
          aria-pressed={value === k}
          class={value === k ? 'chosen' : ''}
        >
          {tr(name)}
        </button>
      ))}
    </div>
  )
}
export function Switch({ label, on, toggle }: { label: string; on: boolean; toggle: (on: boolean) => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      role="switch"
      aria-checked={on}
      onClick={() => toggle(!on)}
      class={'switch ' + (on ? 'on' : '')}
    >
      <i>{on && <Check size={15} strokeWidth={4} />}</i>
    </button>
  )
}
export function Carousel({
  model,
  models,
  choose,
  caption,
  describe = (m) => tr('Choose ') + m.name,
}: {
  model: Model
  models: Model[]
  choose: (id: string) => void
  caption?: ComponentChildren
  describe?: (m: Model) => string
}) {
  const next = (by: number) =>
    choose(models[(models.findIndex((m) => m.id === model.id) + by + models.length) % models.length].id)
  const multiple = models.length > 1
  return (
    <div class="carousel" role="group" aria-label={tr('Tank previews')}>
      {multiple && (
        <button class="nav-arrow" onClick={() => next(-1)} aria-label={tr('Previous tank')}>
          <ChevronLeft />
        </button>
      )}
      <div class="model-name">
        {caption ?? <strong>{model.name}</strong>}
        {multiple && (
          <div class="dots">
            {models.map((m) => {
              const label = describe(m)
              return (
                <button
                  key={m.id}
                  aria-label={label}
                  title={label}
                  onClick={() => choose(m.id)}
                  aria-pressed={m.id === model.id}
                  class={m.id === model.id ? 'selected' : ''}
                />
              )
            })}
          </div>
        )}
      </div>
      {multiple && (
        <button class="nav-arrow" onClick={() => next(1)} aria-label={tr('Next tank')}>
          <ChevronRight />
        </button>
      )}
    </div>
  )
}
export function TeamPick({
  catalog,
  team,
  change,
  ids,
}: {
  catalog: Catalog
  team: string
  change: (id: string) => void
  ids?: string[]
}) {
  return (
    <div class="team-pick">
      {(ids ?? catalog.defaults.teams).map((id) => {
        const t = catalog.teams[id]
        return (
          <button
            type="button"
            key={id}
            aria-label={t.name}
            title={t.name}
            aria-pressed={team === id}
            class={team === id ? 'active' : ''}
            onClick={() => change(id)}
          >
            <Emblem team={t} catalog={catalog} />
          </button>
        )
      })}
    </div>
  )
}
export function TankIcon() {
  return (
    <svg viewBox="0 0 32 28" aria-hidden="true" fill="currentColor">
      <path d="M8 11L10 5Q10 3 13 3H19Q22 3 22 6H31V9H22L24 13H8Z" />
      <path
        fill-rule="evenodd"
        d="M7 14H25A6 6 0 0 1 25 26H7A6 6 0 0 1 7 14ZM7 17A3 3 0 1 0 7 23A3 3 0 1 0 7 17ZM16 17A3 3 0 1 0 16 23A3 3 0 1 0 16 17ZM25 17A3 3 0 1 0 25 23A3 3 0 1 0 25 17Z"
      />
    </svg>
  )
}
export function goalText({ goal, mode }: Pick<Rules, 'goal' | 'mode'>) {
  if (!goal) return tr('No score limit')
  switch (mode) {
    case 'capture':
      return quantity(goal, '{count} capture', '{count} captures')
    case 'relay':
      return quantity(goal, '{count} delivery', '{count} deliveries')
    case 'crown':
      return quantity(goal, '{count} second', '{count} seconds')
    default:
      return quantity(goal, '{count} knockout', '{count} knockouts')
  }
}
export const roundDuration = (minutes: number) => (minutes === 0 ? tr('No time limit') : minutes + ' min')
export const clock = (seconds: number) =>
  Math.floor(Math.ceil(seconds) / 60) + ':' + String(Math.ceil(seconds) % 60).padStart(2, '0')
