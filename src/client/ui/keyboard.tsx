import { tr } from '../i18n.js'
import { menuDismissed } from './menu-sounds.js'
import { useLayoutEffect, useState } from 'preact/hooks'
import { RotateCcw, X } from 'lucide-preact'
import {
  actions,
  allActions,
  changeBinding,
  defaultBindings,
  headings,
  labelKey,
  type Action,
  type Slot,
} from '../bindings.js'
import type { Prefs, Update } from '../profile.js'
import { Picker } from './common.js'

type Selection = { id: Action; slot: Slot }
export function KeyboardEditor({ prefs, update }: { prefs: Prefs; update: Update }) {
  const [listening, listen] = useState<Selection>()
  const [message, notify] = useState('')
  const [confirm, ask] = useState(false)
  function assign(id: Action, slot: Slot, code: string) {
    const next = changeBinding(prefs.bindings, id, slot, code)
    if (!next.map) {
      notify(next.error)
      return
    }
    const edges = { ...prefs.keyEdges }
    for (const key of Object.keys(edges))
      if (
        Object.entries(prefs.bindings).some(
          ([action, keys]) => keys.includes(key) && !next.map[action as Action].includes(key),
        )
      )
        delete edges[key]
    update({ bindings: next.map, keyEdges: edges })
    listen(undefined)
    notify(next.note)
  }
  useLayoutEffect(() => {
    if (!listening) return
    const { id, slot } = listening
    let shift = ''
    function capture(e: KeyboardEvent) {
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.repeat) return
      if (e.code === 'Escape') {
        menuDismissed()
        listen(undefined)
        notify('')
        return
      }
      if (e.code.startsWith('Shift')) {
        shift = e.code
        return
      }
      shift = ''
      if (e.altKey || e.metaKey || (e.ctrlKey && !e.code.startsWith('Control'))) {
        notify(tr('Use a single key or Shift and a key.'))
        return
      }
      assign(id, slot, (e.shiftKey ? 'Shift+' : '') + e.code)
    }
    function released(e: KeyboardEvent) {
      if (shift && e.code === shift) {
        e.preventDefault()
        e.stopImmediatePropagation()
        assign(id, slot, shift)
      }
    }
    const cancel = () => {
      listen(undefined)
      notify('')
    }
    window.addEventListener('keydown', capture, true)
    window.addEventListener('keyup', released, true)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('keydown', capture, true)
      window.removeEventListener('keyup', released, true)
      window.removeEventListener('blur', cancel)
    }
  }, [listening, prefs.bindings])
  return (
    <div class="key-editor">
      <div class="key-tools">
        <div class="key-response">
          <strong>{tr('Key response')}</strong>
          <Picker
            label={tr('Key response')}
            options={[
              ['smooth', tr('Smooth')],
              ['direct', tr('Direct')],
            ]}
            value={prefs.response}
            change={(response) => update({ response })}
          />
        </div>
        <div class="key-response">
          <span role="status" aria-live="polite">
            {message ||
              (listening
                ? tr('Press a key for {action}. Esc cancels.', { action: tr(actions[listening.id][0]) })
                : tr('Select a key to change it. Used keys swap places.'))}
          </span>
          {listening ? (
            <button
              class="key-reset"
              data-ui-sound="drop"
              onClick={() => {
                listen(undefined)
                notify('')
              }}
            >
              {tr('Cancel')}
            </button>
          ) : confirm ? (
            <>
              <button
                class="key-reset"
                onClick={() => {
                  update({ bindings: defaultBindings(), keyEdges: {}, response: 'direct' })
                  ask(false)
                  notify(tr('Default bindings restored.'))
                }}
              >
                {tr('Reset all')}
              </button>
              <button
                class="key-reset"
                data-ui-sound="drop"
                onClick={() => {
                  ask(false)
                  notify('')
                }}
              >
                {tr('Cancel')}
              </button>
            </>
          ) : (
            <button
              class="key-reset"
              onClick={() => {
                ask(true)
                notify(tr('Reset every keyboard binding?'))
              }}
            >
              <RotateCcw size={14} />
              {tr('Defaults')}
            </button>
          )}
        </div>
      </div>
      {allActions.map((id) => (
        <div key={id} class="bind-action">
          {headings[id] && (
            <div class="bind-line bind-head">
              <strong>{tr(headings[id])}</strong>
              <span>{tr('Primary')}</span>
              <span>{tr('Alternate')}</span>
            </div>
          )}
          <div class="bind-line">
            <span>{tr(actions[id][0])}</span>
            {([0, 1] as const).map((slot) => {
              const code = prefs.bindings[id][slot]
              const active = listening?.id === id && listening.slot === slot
              return (
                <div key={slot} class="key-slot">
                  <button
                    class={'bind-key' + (active ? ' listening' : '')}
                    aria-label={tr(slot ? '{action} alternate' : '{action} primary', {
                      action: tr(actions[id][0]),
                    })}
                    aria-pressed={active}
                    onClick={() => {
                      listen(active ? undefined : { id, slot })
                      notify('')
                      ask(false)
                    }}
                  >
                    {active ? tr('Press key') : labelKey(code) || '+'}
                  </button>
                  {slot === 1 && code && (
                    <button
                      class="clear-key"
                      aria-label={tr('Clear {action} alternate', { action: tr(actions[id][0]) })}
                      onClick={() => {
                        ask(false)
                        assign(id, 1, '')
                      }}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      ))}
      <p>
        {tr(
          'Esc always opens the match menu. Your bindings are saved on this device. Some browser shortcuts may take priority.',
        )}
      </p>
    </div>
  )
}
