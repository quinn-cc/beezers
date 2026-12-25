import { useId, useState } from 'preact/hooks'
import { Eye, EyeOff } from 'lucide-preact'
import { minPasswordLength } from '../../shared/community.js'
import { tr } from '../i18n.js'

export function PasswordToggle({
  visible,
  toggle,
  confirmation,
  controls,
}: {
  visible: boolean
  toggle: () => void
  confirmation?: boolean
  controls?: string
}) {
  const label = confirmation
    ? tr(visible ? 'Hide password confirmation' : 'Show password confirmation')
    : tr(visible ? 'Hide password' : 'Show password')
  return (
    <button
      class="password-toggle"
      type="button"
      aria-label={label}
      title={label}
      aria-controls={controls}
      onMouseDown={(e) => e.preventDefault()}
      onClick={toggle}
    >
      {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
    </button>
  )
}

export function PasswordField({
  kind,
  value,
  change,
}: {
  kind: 'login' | 'register' | 'reset' | 'confirm'
  value: string
  change: (value: string) => void
}) {
  const id = useId()
  const [visible, show] = useState(false)
  const confirm = kind === 'confirm'
  return (
    <div class="form-label">
      <label for={id}>
        {tr(confirm ? 'Confirm new password' : kind === 'reset' ? 'New password' : 'Password')}
      </label>
      <span class="password-input">
        <input
          id={id}
          {...(visible ? { type: 'text' as const } : { type: 'password' as const })}
          minLength={kind === 'login' ? 1 : minPasswordLength}
          maxLength={128}
          autoComplete={kind === 'login' ? 'current-password' : 'new-password'}
          autoCapitalize="off"
          spellcheck={false}
          required
          value={value}
          onInput={(e) => change(e.currentTarget.value)}
        />
        <PasswordToggle
          controls={id}
          confirmation={confirm}
          visible={visible}
          toggle={() => show(!visible)}
        />
      </span>
      {kind !== 'login' && !confirm && (
        <small>{tr('Use at least {min} characters.', { min: minPasswordLength })}</small>
      )}
    </div>
  )
}

// One native text field preserves keyboard editing, autofill and a single tab
// stop. The tiles mirror its selection, including select-all and replacements.
export function VerificationCode({
  digits,
  value,
  change,
}: {
  digits: number
  value: string
  change: (value: string) => void
}) {
  const id = useId()
  const [[start, end], select] = useState([0, 0])
  function selection(input: HTMLInputElement) {
    select([input.selectionStart ?? 0, input.selectionEnd ?? 0])
  }
  function update(input: HTMLInputElement) {
    const index = input.selectionStart ?? input.value.length
    const code = input.value.replace(/\D/g, '').slice(0, digits)
    if (input.value !== code) {
      const caret = input.value.slice(0, index).replace(/\D/g, '').length
      input.value = code
      input.setSelectionRange(caret, caret)
    }
    change(code)
    selection(input)
  }
  return (
    <div class="form-label">
      <label for={id}>{tr('Verification code')}</label>
      <div class="code-tiles" style={{ '--digits': digits }}>
        <input
          id={id}
          class="auth-code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          minLength={digits}
          maxLength={digits}
          pattern={'[0-9]{' + digits + '}'}
          value={value}
          onInput={(e) => update(e.currentTarget)}
          onSelect={(e) => selection(e.currentTarget)}
          onFocus={(e) => selection(e.currentTarget)}
          onKeyUp={(e) => selection(e.currentTarget)}
          onClick={(e) => {
            if (!e.detail) return
            const input = e.currentTarget
            const rect = input.getBoundingClientRect()
            const index = Math.floor(((e.clientX - rect.left) / rect.width) * digits)
            const at = Math.max(0, Math.min(index, digits - 1, value.length))
            input.setSelectionRange(at, at + 1)
            selection(input)
          }}
          onPaste={(e) => {
            const text = e.clipboardData?.getData('text')
            if (!text) return
            e.preventDefault()
            const input = e.currentTarget
            const code = text.replace(/\D/g, '')
            if (!code) return
            if (code.length >= digits) input.select()
            input.setRangeText(code, input.selectionStart ?? 0, input.selectionEnd ?? 0, 'end')
            update(input)
          }}
        />
        {Array.from({ length: digits }, (_, i) => {
          const active = start === end ? i === Math.min(start, digits - 1) : i >= start && i < end
          return (
            <span key={i} aria-hidden="true" class={active ? 'active' : ''}>
              {value[i]}
            </span>
          )
        })}
      </div>
    </div>
  )
}
