import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { type IssueSubmission } from '../../src/shared/issues.js'
import { sendIssue } from '../../src/client/issue-report.js'
import { unpack } from './resources.js'

export function interactive() {
  return (
    !process.env.BEEZERS_NO_DIALOG &&
    (process.platform !== 'linux' || !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)) &&
    !process.argv
      .slice(2)
      .some((arg) => /^--(?:help|info|hidden|offscreen|frames|benchmark|capture)(?:=|$)/.test(arg))
  )
}

// Never evaluate diagnostics as a command, markup or a script. A missing
// dialog provider, closing the window, Escape and Enter all decline sending.
function dialog(message: string, action = '') {
  const options = { stdio: 'ignore' as const, windowsHide: true }
  const env = { ...process.env, BEEZERS_DIALOG_TEXT: message, BEEZERS_DIALOG_ACTION: action }
  if (process.platform === 'win32') {
    if (!process.env.BEEZERS_LAUNCHER) return undefined
    const { status } = spawnSync(process.env.BEEZERS_LAUNCHER, ['--issue-dialog'], { stdio: 'ignore', env })
    // Only the helper's two explicit replies mean it displayed the dialog.
    // Let the original GUI launcher handle a blocked or failed helper.
    if (status !== 0 && status !== 42) return undefined
    return status === 42
  }
  if (process.platform === 'darwin') {
    const script = [
      'on run argv',
      'set options to {"Close"}',
      'if (item 2 of argv) is not "" then set end of options to (item 2 of argv)',
      'display dialog (item 1 of argv) with title "Beezers" buttons options default button "Close" cancel button "Close"',
      'end run',
    ].join('\n')
    return spawnSync('/usr/bin/osascript', ['-e', script, '--', message, action], options).status === 0
  }
  const result = spawnSync(
    'zenity',
    [
      ...(action
        ? ['--question', '--default-cancel', '--cancel-label=Close', '--ok-label=' + action]
        : ['--info', '--ok-label=Close']),
      '--no-markup',
      '--width=490',
      '--title=Beezers',
      '--text=' + message,
    ],
    options,
  )
  if (!result.error) return result.status === 0
  try {
    // The Linux package already carries a GTK helper. No WebKit view or
    // 3D renderer is initialized for its plain system dialog.
    return spawnSync(join(unpack(), 'beezers-ui'), ['--issue-dialog'], { ...options, env }).status === 42
  } catch {
    return false
  }
}

export async function offerReport(report: IssueSubmission, show = dialog, send = sendIssue) {
  const details = [
    report.message.slice(0, 450),
    report.code,
    report.version + ' · ' + report.platform + ' · ' + report.stage,
    report.gpu,
    report.graphics?.slice(0, 320),
  ]
    .filter(Boolean)
    .join('\n')
  let prompt =
    details +
    '\n\nReport issue sends this error, build, system, graphics details and available stack locations privately to Beezers.io. No sign-in needed.'
  let action = 'Report issue'
  for (;;) {
    const decision = show(prompt, action)
    if (decision === undefined) return false
    if (!decision) return true
    let receipt: string
    try {
      receipt = await send(report)
    } catch (e) {
      prompt =
        (e instanceof Error ? e.message : 'Could not send the report.') +
        '\n\nRetry this report or close to keep it local.'
      action = 'Retry report'
      continue
    }
    show('Report sent to Beezers.io.\n\nReceipt ' + receipt, '')
    return true
  }
}
