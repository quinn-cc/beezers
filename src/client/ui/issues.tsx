import { tr } from '../i18n.js'
import { render } from 'preact'
import { useRef, useState } from 'preact/hooks'
import { Bug, Check } from 'lucide-preact'
import {
  issueText,
  type IssueDevice,
  type IssueKind,
  type IssueStage,
  type IssueSubmission,
} from '../../shared/issues.js'
import { issueReport, sendIssue } from '../issue-report.js'
import { desktopApp, phoneApp } from '../transport.js'
import { Popup } from './common.js'
import './issues.css'

let device: IssueDevice | undefined
let stage: IssueStage = 'launch'
export function issueContext(next: IssueStage, info?: IssueDevice) {
  stage = next
  if (info) device = info
}

// Do not copy the user agent or any page, referrer or arena URL.
export function browserDevice(gpu?: string): IssueDevice {
  const ua = navigator.userAgent
  const browser = ua.match(/(?:Edg|Firefox|Chrome|Version)\/\d+/)?.[0]
  const platform = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Macintosh/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'Other'
  return {
    client: phoneApp() ? 'phone' : 'browser',
    platform,
    renderer: 'WebGL 2',
    runtime: browser?.replace('Version', 'Safari').replace('/', ' '),
    gpu: gpu ? issueText(gpu, 240) : undefined,
  }
}

function capture(kind: IssueKind, error: unknown, where = stage) {
  return issueReport(device ?? browserDevice(), where, kind, error)
}
function submit(report: IssueSubmission) {
  // Only the local desktop document can reach the native forwarding route.
  // Never send diagnostics to the currently selected multiplayer server.
  if (desktopApp()) return sendIssue(report, location.origin, location.pathname)
  return sendIssue(report)
}

export function ReportAction({
  kind,
  reason,
  where,
  manual = false,
}: {
  kind: IssueKind
  reason: unknown
  where?: IssueStage
  manual?: boolean
}) {
  const [report] = useState(() => capture(kind, reason, where))
  const [note, edit] = useState('')
  const [receipt, done] = useState('')
  const [problem, fail] = useState('')
  const [busy, work] = useState(false)
  const sending = useRef(false)
  const payload = note.trim() ? { ...report, note: issueText(note, 1000) } : report
  const send = async () => {
    if (sending.current) return
    sending.current = true
    work(true)
    fail('')
    try {
      done(await submit(payload))
    } catch (e) {
      fail(e instanceof Error ? e.message : tr('Could not send the report. Please retry.'))
    } finally {
      work(false)
      sending.current = false
    }
  }
  if (receipt)
    return (
      <div class="issue-success" role="status">
        <Check />{' '}
        <div>
          {tr('Report sent')}
          <small>
            {tr('Receipt')} <code>{receipt}</code>
          </small>
        </div>
      </div>
    )
  return (
    <div class="stack tight issue-action">
      {manual && (
        <label>
          {tr('What happened?')}
          <textarea
            maxLength={1000}
            rows={4}
            disabled={busy}
            placeholder={tr('Describe what went wrong. Leave out names, passwords and private codes.')}
            value={note}
            onInput={(e) => edit(e.currentTarget.value)}
          />
        </label>
      )}
      <p class="small">
        {manual
          ? tr(
              'Send your note, build, system and graphics details privately to Beezers.io. No sign-in needed.',
            )
          : tr(
              'Send this error, build, system and graphics details privately to Beezers.io. No sign-in needed.',
            )}
      </p>
      <details>
        <summary>{tr('View report details')}</summary>
        <pre>
          {[
            payload.message,
            payload.note,
            payload.kind + ' · ' + payload.stage,
            new Date(payload.occurred).toISOString(),
            [payload.client, payload.version, payload.revision].filter(Boolean).join(' · '),
            [payload.platform, payload.release, payload.arch, payload.runtime].filter(Boolean).join(' · '),
            payload.renderer,
            payload.gpu,
            payload.graphics,
            payload.code,
            ...(payload.stack ?? []),
          ]
            .filter(Boolean)
            .join('\n')}
        </pre>
      </details>
      {problem && <p role="alert">{tr(problem)}</p>}
      <button
        type="button"
        class={manual ? 'primary' : 'secondary'}
        onClick={send}
        disabled={busy || (manual && !note.trim())}
      >
        <Bug />
        {busy ? tr('Sending…') : problem ? tr('Retry report') : tr('Report issue')}
      </button>
    </div>
  )
}

export function ManualReport({ close }: { close: () => void }) {
  return (
    <Popup title={tr('Report issue')} close={close}>
      <ReportAction manual kind="other" reason="Player report" />
    </Popup>
  )
}

// Mount outside the game tree. A rendering exception can leave that tree
// unable to update. Repeated frame failures must not stack dialogs.
export function watchIssues(onInterrupt: () => void) {
  let showing = false,
    last = '',
    dismissed = 0
  const show = (kind: IssueKind, reason: unknown) => {
    if (showing) return
    const message =
      issueText(reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : '') ||
      tr('Unexpected game error')
    if (last === message && performance.now() - dismissed < 30000) return
    showing = true
    last = message
    const when = stage
    const root = document.createElement('div')
    root.className = 'issue-fault'
    document.body.append(root)
    const close = () => {
      window.removeEventListener('keydown', escape, true)
      render(null, root)
      root.remove()
      showing = false
      dismissed = performance.now()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        close()
      }
    }
    window.addEventListener('keydown', escape, true)
    render(
      <Popup title={kind === 'graphics' ? tr('Graphics interrupted') : tr('Game error')} close={close}>
        <div class="stack">
          <p>{message}</p>
          <ReportAction kind={kind} reason={reason} where={when} />
          {!desktopApp() && (
            <button class="primary" onClick={() => location.reload()}>
              {tr('Reload game')}
            </button>
          )}
        </div>
      </Popup>,
      root,
    )
    onInterrupt()
  }
  window.addEventListener('error', (e) => {
    if (e.filename && /^(?:chrome|moz|safari)-extension:/.test(e.filename)) return
    if (e.error || e.message) show('runtime', e.error ?? e.message)
  })
  window.addEventListener('unhandledrejection', (e) => show('runtime', e.reason))
  const canvas = document.querySelector('canvas')
  let lost: number | undefined
  canvas?.addEventListener('webglcontextlost', () => {
    clearTimeout(lost)
    lost = window.setTimeout(
      () => show('graphics', tr('WebGL lost its connection to the graphics device.')),
      2500,
    )
  })
  canvas?.addEventListener('webglcontextrestored', () => clearTimeout(lost))
}
