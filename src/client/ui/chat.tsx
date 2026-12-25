import { tr } from '../i18n.js'
import { useLayoutEffect, useMemo, useState, useRef } from 'preact/hooks'
import { Send, X, Terminal } from 'lucide-preact'
import { hasTeam } from '../../shared/types.js'
import { syntax, type CommandInfo } from '../../shared/commands.js'
import { completionMenu, insertCompletion, quoteName, type CompletionMenu } from '../completion.js'
import { suggestions } from '../commands.js'
import { PasswordToggle } from './account-fields.js'
import type { MatchView as Session } from './contract.js'

// The list is at most 245 px high. Mount a screenful with overscan on
// first paint, keeping the full list for Tab completion and arrow keys.
const firstPage = 12

export function Chat({ session: s }: { session: Session }) {
  return s.panel === 'chat' ? <Composer s={s} /> : null
}
function Composer({ s }: { s: Session }) {
  const [text, setText] = useState(s.chatStart)
  const [index, select] = useState(0)
  const [expanded, expand] = useState(false)
  const [target, setTarget] = useState(-1)
  const [history, recall] = useState(s.commands.history.length)
  const [browsing, browse] = useState(s.menuCommands)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<CompletionMenu>()
  const cursor = useRef<number | undefined>(undefined)
  const line = text.trimStart()
  const slash = line.startsWith('/') && !line.startsWith('//')
  const definition = slash ? s.commands.lookup(line) : undefined
  const sensitive = definition?.sensitive && /\s/.test(line) ? definition.name : ''
  const [revealed, reveal] = useState(false)
  useLayoutEffect(() => reveal(false), [sensitive])
  const registry = s.commands.visible()
  const commands = slash && !menu && !/\s/.test(line) ? registry : undefined
  const entries = useMemo(() => (commands ? suggestions(commands, line) : []), [commands, line])
  const selected = entries[index] ?? entries[0]
  const size = menu?.choices.length ?? entries.length
  const count = expanded || index >= firstPage - 1 ? size : Math.min(firstPage, size)
  const canTeamChat = !!s.viewer && !s.watching && hasTeam(s.viewer.team, s.arena.rules.mode)
  const team = !s.to && canTeamChat && s.teamChat
  const people = s.frame.pilots
  const roster = slash ? [...people, ...s.observers].map((p) => p.name).join('\n') : ''
  const choicesAtCursor = () =>
    completionMenu(text, input.current?.selectionStart ?? text.length, registry, {
      drivers: people,
      observers: s.observers,
      arena: s.arena,
      pickups: s.frame.pickups,
    })
  useLayoutEffect(() => {
    setMenu(undefined)
    select(0)
    setTarget(-1)
  }, [registry])
  useLayoutEffect(() => {
    setTarget(-1)
    if (!menu?.choices.some((c) => c.player)) return
    const fresh = index < 0 ? choicesAtCursor() : undefined
    setMenu(fresh)
    select(fresh ? -1 : 0)
  }, [roster])
  useLayoutEffect(() => {
    if (cursor.current !== undefined) {
      input.current?.setSelectionRange(cursor.current, cursor.current)
      cursor.current = undefined
    }
  })
  const recipients = s.to ? people.filter((p) => !p.bot && p.id !== s.welcome.id) : []
  const gone = !!s.to && !recipients.some((p) => p.id === s.to)
  const cycle = (direction: number) => {
    if (!recipients.length) return
    const at = recipients.findIndex((p) => p.id === s.to)
    const start = at < 0 ? (direction > 0 ? -1 : 0) : at
    s.to = recipients[(start + direction + recipients.length) % recipients.length].id
    s.change()
  }
  const targetName = target >= 0 ? people[target]?.name : undefined
  const close = () => s.show('race')
  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true })
  }, [])
  useLayoutEffect(() => {
    const panel = list.current
    if (!panel) return
    if (index <= 0) {
      panel.scrollTop = 0
      return
    }
    const button = panel.children.item(index) as HTMLElement | null
    if (!button) return
    const delta = button.getBoundingClientRect().top - panel.getBoundingClientRect().top
    if (delta < 0) panel.scrollTop += delta
    else if (delta + button.offsetHeight > panel.clientHeight)
      panel.scrollTop += delta + button.offsetHeight - panel.clientHeight
  }, [index, line])
  const fill = (d: CommandInfo) => {
    const slot = d.target === 0 && targetName ? quoteName(targetName) : ''
    setMenu(undefined)
    setText('/' + d.name + ' ' + slot)
    browse(false)
    select(0)
    setTarget(-1)
    input.current?.focus()
  }
  const complete = (items: CompletionMenu, at: number, keep = false) => {
    const result = insertCompletion(text, items, at)
    if (result.text.length > 500) return
    cursor.current = result.caret
    setText(result.text)
    setMenu(keep ? result.menu : undefined)
    select(keep ? at : 0)
    setTarget(-1)
    browse(false)
    input.current?.focus()
  }
  // Live frames refresh the surrounding HUD many times a second. Keep
  // the command list intact until the selection, query or roster changes.
  const options = useMemo(
    () =>
      (menu?.choices ?? entries).slice(0, count).map((d, i) => (
        <button
          role="option"
          type="button"
          id={'command-option-' + i}
          key={'name' in d ? d.name : d.value}
          aria-setsize={size}
          aria-posinset={i + 1}
          aria-selected={i === index}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => ('name' in d ? fill(d) : complete(menu!, i))}
        >
          <b>{'name' in d ? '/' + d.name : d.label}</b>
          <span>{'name' in d ? d.summary : d.description}</span>
        </button>
      )),
    [entries, menu, index, targetName, count, text],
  )
  const submit = () => {
    if (slash) {
      if (menu) {
        complete(menu, Math.max(index, 0))
        return
      }
      if (
        selected &&
        (browsing || !definition) &&
        (!definition || selected !== definition || !!selected.usage)
      ) {
        fill(selected)
        return
      }
      if (line.trim() !== '/') s.commands.run(line.trim())
    } else if (gone) return
    else if (line.trim() && s.engine.prefs.chat)
      s.send({ op: 'chat', text: line.trim().slice(0, 140), team, to: s.to || undefined })
    close()
  }
  return (
    <div class={'chat active' + (slash ? ' command-line' : '')}>
      {slash ? (
        <div class="command-box">
          <header>
            <b>{menu ? tr('Suggestions') : browsing ? tr('Commands') : tr('Command')}</b>
            <span>
              {s.commands.rank} · {s.welcome.quick ? tr('Quick Play') : s.welcome.code}
            </span>
          </header>
          {size > 0 ? (
            <div
              data-ui-sound="none"
              role="listbox"
              id="command-options"
              ref={list}
              aria-label={menu ? tr('Suggestions') : tr('Commands')}
              class={'command-items' + (menu && !menu.command ? ' argument-items' : '')}
              onScroll={
                expanded
                  ? undefined
                  : (e) => {
                      if (e.currentTarget.scrollTop > 0) expand(true)
                    }
              }
            >
              {options}
              {count < size && (
                <div
                  aria-hidden="true"
                  class="command-placeholder"
                  style={{ '--rows': String(size - count) }}
                />
              )}
            </div>
          ) : null}
          <div class="command-description">
            {menu?.command ? (
              <b>{menu.choices[index]?.label ?? line}</b>
            ) : selected || definition ? (
              <>
                <b>{syntax(selected ?? definition!)}</b>
                {selected?.target === 0 ? <span>← → {targetName ?? tr('Player')}</span> : null}
                {!selected ? <small>{definition?.summary}</small> : null}
              </>
            ) : (
              <span>{tr('Unknown command. Use /? to list commands.')}</span>
            )}
          </div>
          {size > 0 && <footer>{tr('↑ ↓ Browse　 Tab / Shift+Tab Cycle　 Enter Select　 Esc Close')}</footer>}
        </div>
      ) : null}
      <form
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        {slash ? (
          <button
            class="chat-channel"
            type="button"
            aria-label={tr('Browse commands')}
            onClick={() => {
              setMenu(undefined)
              setText('/')
              select(0)
              browse(true)
              input.current?.focus()
            }}
          >
            <Terminal />
          </button>
        ) : s.to ? (
          <select
            title={tr('Change recipient with Left and Right')}
            aria-label={tr('Message recipient')}
            value={s.to}
            onChange={(e) => {
              if (!e.currentTarget.value) return
              s.to = e.currentTarget.value
              s.change()
              input.current?.focus()
            }}
          >
            {gone && (
              <option disabled value={s.to}>
                {tr('Player left')}
              </option>
            )}
            {recipients.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        ) : (
          <button
            class="chat-channel"
            type="button"
            disabled={!canTeamChat}
            onClick={() => {
              s.teamChat = !team
              s.change()
              input.current?.focus()
            }}
          >
            {team ? tr('Team') : tr('All')}
          </button>
        )}
        <input
          ref={input}
          value={text}
          aria-label={tr('Chat message')}
          aria-expanded={slash && !sensitive ? !!size : undefined}
          aria-controls={size ? 'command-options' : undefined}
          aria-autocomplete={slash && !sensitive ? 'list' : undefined}
          aria-activedescendant={size && index >= 0 ? 'command-option-' + index : undefined}
          placeholder={
            gone && !slash
              ? tr('Choose another recipient')
              : s.to && !slash
                ? tr('Direct message  ·  ← → to switch players')
                : team && !slash
                  ? tr('Message your team…')
                  : tr('Say something…')
          }
          maxLength={slash ? 500 : 140}
          {...(sensitive && !revealed
            ? { type: 'password' as const }
            : { type: 'text' as const, role: slash && !sensitive ? ('combobox' as const) : undefined })}
          autoComplete={definition?.sensitive ? 'new-password' : 'off'}
          autoCapitalize="off"
          spellcheck={false}
          onClick={() => {
            if (menu) {
              setMenu(undefined)
              select(0)
            }
          }}
          onInput={(e) => {
            setMenu(undefined)
            setText(e.currentTarget.value.replace(/[\p{Cc}\p{Cf}]/gu, ''))
            select(0)
            setTarget(-1)
            browse(false)
            recall(s.commands.history.length)
          }}
          onKeyDown={(e) => {
            if (e.isComposing) return
            if (
              !slash &&
              s.to &&
              !e.altKey &&
              !e.metaKey &&
              !e.ctrlKey &&
              !e.shiftKey &&
              (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
            ) {
              e.preventDefault()
              cycle(e.key === 'ArrowLeft' ? -1 : 1)
              return
            }
            if (e.key === 'Tab' && slash && !e.altKey && !e.ctrlKey && !e.metaKey) {
              e.preventDefault()
              if (selected?.target === 0 && targetName) {
                fill(selected)
                return
              }
              if (menu) {
                if (browsing && index >= 0 && !e.shiftKey) {
                  complete(menu, index)
                  return
                }
                const at = e.shiftKey ? (index <= 0 ? size - 1 : index - 1) : (index + 1) % size
                complete(menu, at, size > 1)
                return
              }
              const items = choicesAtCursor()
              if (!items) return
              const total = items.choices.length
              const at = e.shiftKey
                ? total - 1
                : browsing && items.command
                  ? index
                  : total === 1 && !items.advance
                    ? 0
                    : -1
              complete(items, at, total > 1 || at === -1)
              return
            }
            if (menu && e.key === 'ArrowRight' && index >= 0) {
              e.preventDefault()
              complete(menu, index)
              return
            }
            if (menu && ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape'].includes(e.key)) {
              setMenu(undefined)
              select(0)
              if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                return
              }
            }
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              const dir = e.key === 'ArrowUp' ? -1 : 1
              if (size && !e.shiftKey) {
                select(index < 0 ? (dir > 0 ? 0 : size - 1) : (index + dir + size) % size)
                browse(true)
                setTarget(-1)
              } else {
                setMenu(undefined)
                const h = s.commands.history
                const next = Math.min(h.length, Math.max(0, history + dir))
                setText(h[next] ?? s.chatStart)
                select(0)
                recall(next)
                browse(false)
              }
            }
            if (
              selected?.target === 0 &&
              people.length &&
              (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
            ) {
              e.preventDefault()
              const dir = e.key === 'ArrowLeft' ? -1 : 1
              setTarget(((target === -1 ? (dir > 0 ? -1 : 0) : target) + dir + people.length) % people.length)
              browse(true)
            }
          }}
        />
        {sensitive && <PasswordToggle visible={revealed} toggle={() => reveal(!revealed)} />}
        <button data-ui-sound="none" type="submit" aria-label={tr('Send')} disabled={!slash && gone}>
          <Send />
        </button>
        <button data-ui-sound="drop" type="button" aria-label={tr('Cancel chat')} onClick={close}>
          <X />
        </button>
      </form>
    </div>
  )
}
