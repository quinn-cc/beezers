import { practiceSite, phoneApp, desktopApp as nativeMenu } from '../transport.js'
import { createContext, type ComponentChildren } from 'preact'
import { useContext, useEffect, useState, useCallback, useRef } from 'preact/hooks'
import { ArrowLeft, BadgeCheck, Mail, LogOut, UserPlus, KeyRound, UsersRound } from 'lucide-preact'
import {
  accountNameHelp,
  accountNamePattern,
  minPasswordLength,
  type AccountResult,
  type AccountState,
  type CodeRequest,
  type PlayerAccount,
} from '../../shared/community.js'
import './account.css'
export { nativeMenu }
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
  if (!response.ok) throw Error(value.error || 'The server could not complete that request.')
  return value as T
}
// Survives closing a dialog, but stays in the current server's in-memory
// provider. Passwords, verification digits and session tokens never live here.
interface Verification {
  mode: 'verify' | 'reset'
  challenge: string
  email: string
  resendAt: number
  expiresAt: number
}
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
  const [login, setLogin] = useState('')
  const [code, setCode] = useState('')
  const challenge = pending?.challenge
  const [busy, working] = useState(false)
  const [error, report] = useState('')
  const until = pending?.resendAt ?? 0
  const [time, tick] = useState(Date.now())
  const confirm = mode === 'verify' || mode === 'reset'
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
          mode: mode === 'forgot' || mode === 'reset' ? 'reset' : 'verify',
          resendAt: now + details.resendIn * 1000,
          expiresAt: now + details.validFor * 1000,
        })
        setPassword('')
        setCode('')
        tick(now)
        return
      }
      const data = await request<AccountResult>(
        'account/' + (player ? 'logout' : mode),
        player
          ? {}
          : mode === 'login'
            ? { login, password }
            : mode === 'verify'
              ? { challenge, code }
              : { challenge, code, password },
      )
      setPlayer(data.player)
      setName('')
      setLogin('')
      setEmail('')
      switchTo('login')
      done?.()
    } catch (error) {
      report(error instanceof Error ? error.message : 'Could not connect to the account service.')
    } finally {
      working(false)
    }
  }
  if (!account) return <div role="status">Checking your account…</div>
  if (!account.enabled)
    return (
      <div class="account-form">
        <p>Accounts are unavailable on this server.</p>
        <button class="secondary" onClick={refresh}>
          Retry
        </button>
      </div>
    )
  if (!account.secure)
    return (
      <p>
        Sign in on this server’s HTTPS address or from the computer hosting the game. You can still play on
        the LAN as a guest.
      </p>
    )
  if (account.player)
    return (
      <div class="account-form">
        <div class="signed">
          <BadgeCheck />
          <div>
            <strong>{account.player.name}</strong>
            <p>Your pilot name is reserved.</p>
          </div>
        </div>
        {!nativeMenu() && done && (
          <a class="secondary" href="/community/">
            <UsersRound />
            Groups and forums
          </a>
        )}
        {error && (
          <p role="alert" class="error-text">
            {error}
          </p>
        )}
        <button class="secondary" disabled={busy} onClick={() => void perform()}>
          <LogOut />
          Sign out
        </button>
      </div>
    )
  const remaining = Math.max(0, Math.ceil((until - time) / 1000))
  const reset = mode === 'reset'
  const registering = mode === 'register'
  const hasMail = account.delivery !== 'off'
  const passwordInput = mode === 'login' || registering || reset
  return (
    <form
      class="account-form"
      onSubmit={(e) => {
        e.preventDefault()
        void perform()
      }}
    >
      {mode === 'login' && <p>Sign in to use your reserved pilot name.</p>}
      {registering && <p>Verify your email to reserve a pilot name on this server.</p>}
      {mode === 'forgot' && <p>Enter the email you registered with to request a new password.</p>}
      {confirm && (
        <div class="signed" role="status">
          <Mail />
          <div>
            <strong>Check your email</strong>
            <p>Look for an eight-digit code at {pending?.email}. It expires in 10 minutes.</p>
          </div>
        </div>
      )}
      {nativeMenu() && (
        <p class="auth-host">
          Server · {document.querySelector<HTMLMetaElement>('meta[name="game-server"]')?.content}
        </p>
      )}
      {registering && (
        <label class="form-label">
          Pilot name
          <input
            required
            maxLength={16}
            minLength={3}
            autoComplete="username"
            value={name}
            onInput={(e) => setName(e.currentTarget.value)}
          />
          <small>{accountNameHelp}</small>
        </label>
      )}
      {mode === 'login' && (
        <label class="form-label">
          Pilot name or email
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
          Email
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
          Verification code
          <input
            class="auth-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            minLength={8}
            maxLength={8}
            pattern="[0-9]{8}"
            value={code}
            onInput={(e) => {
              setCode((e.currentTarget.value = e.currentTarget.value.replace(/\D/g, '')))
            }}
          />
        </label>
      )}
      {passwordInput && (
        <label class="form-label">
          {reset ? 'New password' : 'Password'}
          <input
            type="password"
            minLength={mode === 'login' ? 1 : minPasswordLength}
            maxLength={128}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
            value={password}
            onInput={(e) => setPassword(e.currentTarget.value)}
          />
          {mode !== 'login' && <small>Use at least {minPasswordLength} characters.</small>}
        </label>
      )}
      {account.delivery === 'local' && mode !== 'login' && (
        <p class="mail-note">
          Local test server · Find the message in the <b>local-mail</b> folder in your Beezers data directory.
          No email leaves this computer.
        </p>
      )}
      {!hasMail && (
        <p class="mail-note">
          Registration and password resets need a mail server. Ask the host to configure email delivery.
        </p>
      )}
      {error && (
        <p role="alert" class="error-text">
          {error}
        </p>
      )}
      <button class="primary" type="submit" disabled={busy || (!hasMail && mode !== 'login')}>
        {registering ? <UserPlus /> : confirm ? <BadgeCheck /> : <KeyRound />}
        {busy ? 'Please wait…' : labels[mode]}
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
              Create account
            </button>
            <button class="link" type="button" disabled={!hasMail || busy} onClick={() => switchTo('forgot')}>
              Forgot password?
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
              Back to sign in
            </button>
            {confirm && (
              <button
                class="link"
                type="button"
                disabled={!!remaining || busy}
                onClick={() => void perform(true)}
              >
                {remaining ? 'Resend in ' + remaining + 's' : 'Resend code'}
              </button>
            )}
          </>
        )}
      </div>
    </form>
  )
}
