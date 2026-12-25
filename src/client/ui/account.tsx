import { tr } from '../i18n.js'
import { practiceSite, phoneApp, desktopApp as nativeMenu } from '../transport.js'
import { createContext, type ComponentChildren } from 'preact'
import { useContext, useEffect, useState, useCallback, useRef } from 'preact/hooks'
import { ArrowLeft, BadgeCheck, Mail, LogOut, UserPlus, KeyRound, UsersRound } from 'lucide-preact'
import {
  accountNameHelp,
  accountNamePattern,
  minPasswordLength,
  registrationCodeLength,
  resetCodeLength,
  type AccountResult,
  type AccountState,
  type CodeRequest,
  type PlayerAccount,
  type VerifiedReset,
} from '../../shared/community.js'
import './account.css'
export { nativeMenu }
class AccountError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}
export async function request<T>(action: string, body?: unknown): Promise<T> {
  const response = await fetch('/api/' + action, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(32000),
    headers: {
      'X-Beezers': 'account',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(nativeMenu() ? { 'X-Beezers-View': location.pathname } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const value = await response.json()
  if (!response.ok)
    throw new AccountError(value.error || tr('The server could not complete that request.'), response.status)
  return value as T
}
// Survives closing a dialog, but stays in the current server's in-memory
// provider. Passwords, verification digits and session tokens never live here.
type Verification = {
  email: string
  expiresAt: number
} & (
  | { mode: 'verify' | 'verify-reset'; challenge: string; resendAt: number }
  | { mode: 'reset'; resetToken: string }
)
interface Access {
  account: AccountState | null
  pending?: Verification
  remember: (value?: Verification) => void
  setPlayer: (player: PlayerAccount | null) => void
  refresh: () => void
}
const context = createContext<Access>({
  account: null,
  setPlayer: () => {},
  refresh: () => {},
  remember: () => {},
})
export const useAccount = () => useContext(context)
const offline = { enabled: false, secure: false, player: null, delivery: 'off' } as const
export function AccountProvider({ children }: { children: ComponentChildren }) {
  const [account, set] = useState<AccountState | null>(null)
  const [pending, setPending] = useState<Verification>()
  const generation = useRef(0)
  useEffect(() => {
    if (!pending) return
    const expiry = window.setTimeout(
      () => setPending((current) => (current === pending ? undefined : current)),
      Math.max(0, pending.expiresAt - Date.now()),
    )
    return () => clearTimeout(expiry)
  }, [pending])
  const refresh = useCallback(() => {
    if (practiceSite() || phoneApp()) return set(offline)
    const current = ++generation.current
    void request<AccountState>('account/session')
      .then((value) => {
        if (generation.current === current) {
          if (value.player) setPending(undefined)
          set(value)
        }
      })
      .catch(() => {
        if (generation.current === current) set(offline)
      })
  }, [])
  useEffect(() => {
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])
  return (
    <context.Provider
      value={{
        account,
        pending,
        remember: setPending,
        refresh,
        setPlayer: (player) => {
          generation.current++
          setPending(undefined)
          set((v) => ({
            ...(v ?? offline),
            player,
            modReviewer: undefined,
            garage: v?.garage && { ...v.garage, owned: [] },
          }))
          if (player) refresh()
        },
      }}
    >
      {children}
    </context.Provider>
  )
}
type Method = 'register' | 'login' | 'forgot'
type Action = Method | Verification['mode']
const labels: Record<Action, string> = {
  register: 'Create account',
  login: 'Sign in',
  forgot: 'Send reset code',
  verify: 'Verify email',
  'verify-reset': 'Verify code',
  reset: 'Reset password',
}
export function AccountForm({
  done,
  initialName = '',
  start = 'login',
}: {
  done?: () => void
  initialName?: string
  start?: 'login' | 'register'
}) {
  const { account, setPlayer, refresh, pending, remember } = useAccount()
  const [method, change] = useState<Method>(
    pending ? (pending.mode === 'verify' ? 'register' : 'forgot') : start,
  )
  const mode = pending?.mode ?? method
  const [name, setName] = useState(initialName)
  const [email, setEmail] = useState(pending?.email ?? '')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [resetComplete, setResetComplete] = useState(false)
  const [login, setLogin] = useState('')
  const [code, setCode] = useState('')
  const verification = pending?.mode === 'reset' ? undefined : pending
  const challenge = verification?.challenge
  const [busy, working] = useState(false)
  const [error, report] = useState('')
  const until = verification?.resendAt ?? 0
  const [time, tick] = useState(Date.now())
  const confirm = !!verification
  const digits = mode === 'verify-reset' ? resetCodeLength : registrationCodeLength
  const reset = mode === 'reset'
  const form = useRef<HTMLFormElement>(null)
  const expires = useRef(0)
  useEffect(() => {
    if (pending) {
      setEmail(pending.email)
      expires.current = pending.expiresAt
    } else {
      if (expires.current && Date.now() >= expires.current && !resetComplete && method !== 'login') {
        setCode('')
        setPassword('')
        setConfirmation('')
        report(tr('Verification expired. Request a new code.'))
      }
      expires.current = 0
    }
  }, [pending])
  useEffect(() => {
    if (confirm || reset || resetComplete)
      form.current?.querySelector<HTMLInputElement>(resetComplete ? 'input[type=password]' : 'input')?.focus()
  }, [mode, resetComplete])
  useEffect(() => {
    if (!until) return
    const timer = setInterval(() => {
      const now = Date.now()
      tick(now)
      if (now >= until) clearInterval(timer)
    }, 1000)
    return () => clearInterval(timer)
  }, [until])
  function switchTo(next: Method) {
    report('')
    change(next)
    setCode('')
    setPassword('')
    setConfirmation('')
    setResetComplete(false)
    remember()
  }
  async function perform(resend = false) {
    if (busy || !account) return
    working(true)
    report('')
    try {
      const player = account.player
      if (!player && (resend || mode === 'register' || mode === 'forgot')) {
        if (mode === 'register' && (!accountNamePattern.test(name.trim()) || name.trim().includes('  ')))
          throw Error(accountNameHelp)
        const details = await request<CodeRequest>(
          'account/' + (resend ? 'resend' : mode),
          resend ? { challenge } : mode === 'register' ? { email, name, password } : { email },
        )
        const now = Date.now()
        remember({
          challenge: details.challenge,
          email: pending?.email ?? email,
          mode: mode === 'forgot' || mode === 'verify-reset' ? 'verify-reset' : 'verify',
          resendAt: now + details.resendIn * 1000,
          expiresAt: now + details.validFor * 1000,
        })
        setPassword('')
        setConfirmation('')
        setCode('')
        tick(now)
        return
      }
      if (!player && confirm && code.length !== digits)
        throw Error(tr('Enter the {digits} digits in your email.', { digits }))
      if (!player && pending?.mode === 'verify-reset') {
        const details = await request<VerifiedReset>('account/verify-reset', { challenge, code })
        setCode('')
        remember({
          mode: 'reset',
          email: pending.email,
          resetToken: details.resetToken,
          expiresAt: Date.now() + details.validFor * 1000,
        })
        return
      }
      if (!player && pending?.mode === 'reset') {
        if (password.length < minPasswordLength)
          throw Error(tr('Use at least {min} characters for your new password.', { min: minPasswordLength }))
        if (password !== confirmation) throw Error(tr('The passwords do not match. Enter them again.'))
        await request('account/reset', {
          resetToken: pending.resetToken,
          password,
          confirmPassword: confirmation,
        })
        switchTo('login')
        setLogin(pending.email)
        setResetComplete(true)
        return
      }
      const data = await request<AccountResult>(
        'account/' + (player ? 'logout' : mode),
        player ? {} : mode === 'login' ? { login, password } : { challenge, code },
      )
      setPlayer(data.player)
      setName('')
      setLogin('')
      setEmail('')
      switchTo('login')
      done?.()
    } catch (error) {
      if (reset && error instanceof AccountError && error.status === 410) switchTo('forgot')
      report(error instanceof Error ? error.message : tr('Could not connect to the account service.'))
    } finally {
      working(false)
    }
  }
  if (!account) return <div role="status">{tr('Checking your account…')}</div>
  if (!account.enabled)
    return (
      <div class="account-form">
        <p>{tr('Accounts are unavailable on this server.')}</p>
        <button class="secondary" onClick={refresh}>
          {tr('Retry')}
        </button>
      </div>
    )
  if (!account.secure)
    return (
      <p>
        {tr(
          'Sign in on this server’s HTTPS address or from the computer hosting the game. You can still play on the LAN as a guest.',
        )}
      </p>
    )
  if (account.player)
    return (
      <div class="account-form">
        <div class="signed">
          <BadgeCheck />
          <div>
            <strong>{account.player.name}</strong>
            <p>{tr('Your pilot name is reserved.')}</p>
          </div>
        </div>
        {!nativeMenu() && done && (
          <a class="secondary" href="/community/">
            <UsersRound />
            {tr('Groups and forums')}
          </a>
        )}
        {error && (
          <p role="alert" class="error-text">
            {tr(error)}
          </p>
        )}
        <button class="secondary" disabled={busy} onClick={() => void perform()}>
          <LogOut />
          {tr('Sign out')}
        </button>
      </div>
    )
  const remaining = Math.max(0, Math.ceil((until - time) / 1000))
  const registering = mode === 'register'
  const hasMail = account.delivery !== 'off'
  const passwordInput = mode === 'login' || registering || reset
  return (
    <form
      ref={form}
      class="account-form"
      noValidate={confirm || reset}
      onSubmit={(e) => {
        e.preventDefault()
        void perform()
      }}
    >
      {mode === 'login' &&
        (resetComplete ? (
          <p role="status">{tr('Password reset. Sign in with your new password.')}</p>
        ) : (
          <p>{tr('Sign in to use your reserved pilot name.')}</p>
        ))}
      {registering && <p>{tr('Verify your email to reserve a pilot name on this server.')}</p>}
      {mode === 'forgot' && <p>{tr('Enter the email you registered with to request a new password.')}</p>}
      {confirm && (
        <div class="signed" role="status">
          <Mail />
          <div>
            <strong>{tr('Check your email')}</strong>
            <p>
              {tr('Enter the {digits}-digit code sent to {email}. It expires in 10 minutes.', {
                digits,
                email: pending?.email ?? '',
              })}
            </p>
          </div>
        </div>
      )}
      {reset && (
        <p role="status">
          {tr('Code verified. Choose a new password for {email}.', { email: pending?.email ?? '' })}
        </p>
      )}
      {registering && (
        <label class="form-label">
          {tr('Pilot name')}
          <input
            required
            maxLength={16}
            minLength={3}
            autoComplete="username"
            value={name}
            onInput={(e) => setName(e.currentTarget.value)}
          />
          <small>{tr(accountNameHelp)}</small>
        </label>
      )}
      {mode === 'login' && (
        <label class="form-label">
          {tr('Pilot name or email')}
          <input
            required
            autoComplete="username"
            value={login}
            maxLength={254}
            onInput={(e) => setLogin(e.currentTarget.value)}
          />
        </label>
      )}
      {(registering || mode === 'forgot') && (
        <label class="form-label">
          {tr('Email')}
          <input
            required
            type="email"
            maxLength={254}
            autoComplete="email"
            value={email}
            onInput={(e) => setEmail(e.currentTarget.value.trim())}
          />
        </label>
      )}
      {confirm && (
        <label class="form-label">
          {tr('Verification code')}
          <input
            class="auth-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            minLength={digits}
            maxLength={digits}
            pattern={'[0-9]{' + digits + '}'}
            value={code}
            onInput={(e) => {
              setCode((e.currentTarget.value = e.currentTarget.value.replace(/\D/g, '')))
            }}
          />
        </label>
      )}
      {passwordInput && (
        <label class="form-label">
          {reset ? tr('New password') : tr('Password')}
          <input
            type="password"
            minLength={mode === 'login' ? 1 : minPasswordLength}
            maxLength={128}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
            value={password}
            onInput={(e) => setPassword(e.currentTarget.value)}
          />
          {mode !== 'login' && (
            <small>{tr('Use at least {min} characters.', { min: minPasswordLength })}</small>
          )}
        </label>
      )}
      {reset && (
        <label class="form-label">
          {tr('Confirm new password')}
          <input
            type="password"
            autoComplete="new-password"
            required
            maxLength={128}
            value={confirmation}
            onInput={(e) => setConfirmation(e.currentTarget.value)}
          />
        </label>
      )}
      {account.delivery === 'local' && mode !== 'login' && !reset && (
        <p class="mail-note">
          {tr('Local test server · Find the message in the')} <b>local-mail</b>{' '}
          {tr('folder in your Beezers data directory. No email leaves this computer.')}
        </p>
      )}
      {!hasMail && !pending && (
        <p class="mail-note">
          {tr(
            'Registration and password resets need a mail server. Ask the host to configure email delivery.',
          )}
        </p>
      )}
      {error && (
        <p role="alert" class="error-text">
          {tr(error)}
        </p>
      )}
      <button class="primary" type="submit" disabled={busy || (!hasMail && !pending && mode !== 'login')}>
        {registering ? <UserPlus /> : confirm ? <BadgeCheck /> : <KeyRound />}
        {busy ? tr('Please wait…') : tr(labels[mode])}
      </button>
      <div class="account-links">
        {mode === 'login' ? (
          <>
            <button
              class="link"
              type="button"
              disabled={!hasMail || busy}
              onClick={() => switchTo('register')}
            >
              {tr('Create account')}
            </button>
            <button class="link" type="button" disabled={!hasMail || busy} onClick={() => switchTo('forgot')}>
              {tr('Forgot password?')}
            </button>
          </>
        ) : (
          <>
            <button
              data-ui-sound="drop"
              class="link"
              type="button"
              disabled={busy}
              onClick={() => switchTo('login')}
            >
              <ArrowLeft />
              {tr('Back to sign in')}
            </button>
            {confirm && (
              <button
                class="link"
                type="button"
                disabled={!hasMail || !!remaining || busy}
                onClick={() => void perform(true)}
              >
                {remaining ? tr('Resend in ') + remaining + 's' : tr('Resend code')}
              </button>
            )}
          </>
        )}
      </div>
    </form>
  )
}
