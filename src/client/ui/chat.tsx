import { tr } from '../i18n.js'
import { useLayoutEffect, useMemo, useState, useRef } from 'preact/hooks'
import { Send, X, Terminal } from 'lucide-preact'
import { hasTeam } from '../../shared/types.js'
import { syntax, type CommandInfo } from '../../shared/commands.js'
import { TabCycle, quoteName } from '../completion.js'
import { suggestions } from '../commands.js'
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
  const completion = useRef(new TabCycle())
  const line = text.trimStart()
  const slash = line.startsWith('/') && !line.startsWith('//')
  const definition = slash ? s.commands.lookup(line) : undefined
  const commands = slash && !/\s/.test(line) ? s.commands.visible() : undefined
  const entries = useMemo(() => (commands ? suggestions(commands, line) : []), [commands, line])
  const selected = entries[index] ?? entries[0]
  const count = expanded || index >= firstPage - 1 ? entries.length : Math.min(firstPage, entries.length)
  const canTeamChat = !!s.viewer && !s.watching && hasTeam(s.viewer.team, s.arena.rules.mode)
  const team = !s.to && canTeamChat && s.teamChat
  const people = s.frame.pilots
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
    if (!index) {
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
    completion.current.reset()
    setText('/' + d.name + ' ' + slot)
    browse(false)
    select(0)
    setTarget(-1)
    input.current?.focus()
  }
  // Live frames refresh the surrounding HUD many times a second. Keep
  // the command list intact until the selection, query or roster changes.
  const options = useMemo(
    () =>
      entries.slice(0, count).map((d, i) => (
        <button
          role="option"
          type="button"
          key={d.name}
          aria-setsize={entries.length}
          aria-posinset={i + 1}
          aria-selected={selected === d}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => fill(d)}
        >
          <b>/{d.name}</b>
          <span>{d.summary}</span>
        </button>
      )),
    [entries, selected, targetName, count],
  )
  const submit = () => {
    if (slash) {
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
            <b>{browsing ? tr('Commands') : tr('Command')}</b>
            <span>
              {s.commands.rank} · {s.welcome.quick ? tr('Quick Play') : s.welcome.code}
            </span>
          </header>
          {entries.length > 0 ? (
            <div
              data-ui-sound="none"
              role="listbox"
              ref={list}
              aria-label={tr('Commands')}
              class="command-items"
              onScroll={
                expanded
                  ? undefined
                  : (e) => {
                      if (e.currentTarget.scrollTop > 0) expand(true)
                    }
              }
            >
              {options}
              {count < entries.length && (
                <div
                  aria-hidden="true"
                  class="command-placeholder"
                  style={{ '--rows': String(entries.length - count) }}
                />
              )}
            </div>
          ) : null}
          <div class="command-description">
            {selected || definition ? (
              <>
                <b>{syntax(selected ?? definition!)}</b>
                {selected?.target === 0 ? <span>← → {targetName ?? tr('Player')}</span> : null}
                {!selected ? <small>{definition?.summary}</small> : null}
              </>
            ) : (
              <span>{tr('Unknown command. Use /? to list commands.')}</span>
            )}
          </div>
          {entries.length > 0 && (
            <footer>{tr('↑ ↓ Browse　 Tab / Shift+Tab Cycle　 Enter Select　 Esc Close')}</footer>
          )}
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
          {...(definition?.sensitive && line.includes(' ')
            ? { type: 'password' as const }
            : { type: 'text' as const })}
          autoComplete={definition?.sensitive ? 'new-password' : 'off'}
          autoCapitalize="off"
          spellcheck={false}
          onInput={(e) => {
            completion.current.reset()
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
              const names = [...people, ...s.observers].map((p) => p.name)
              const value = completion.current.next(text, s.commands.visible(), names, e.shiftKey, index)
              if (value) {
                setText(value)
                select(0)
                setTarget(-1)
                browse(false)
              }
              return
            }
            if (e.key !== 'Shift') completion.current.reset()
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              const dir = e.key === 'ArrowUp' ? -1 : 1
              if (entries.length && !e.shiftKey) {
                select((index + dir + entries.length) % entries.length)
                browse(true)
                setTarget(-1)
              } else {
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
