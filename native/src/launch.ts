import { spawn } from 'node:child_process'
import { isSea } from 'node:sea'
import {
  abruptReport,
  currentDevice,
  desktopReport,
  failure,
  saveFailure,
  type DesktopMessage,
  type DesktopState,
} from './failure.js'
import { interactive, offerReport } from './reporter.js'
import type { IssueSubmission } from '../../src/shared/issues.js'

// The supervisor never imports SDL, Skia or Vulkan. Watch one specific
// process over private IPC so an old log, or a second running game, can
// never become the payload of a new crash. No per-frame work or polling.
async function supervise() {
  let snapshot: DesktopState = { stage: 'launch', device: currentDevice() }
  let report: IssueSubmission | undefined
  try {
    const child = spawn(process.execPath, process.argv.slice(isSea() ? 2 : 1), {
      stdio:
        process.platform === 'win32' && process.env.BEEZERS_LAUNCHER
          ? ['ignore', 'ignore', 'ignore', 'ipc']
          : ['inherit', 'inherit', 'inherit', 'ipc'],
      windowsHide: true,
      env: { ...process.env, BEEZERS_GAME_CHILD: '1' },
    })
    child.on('message', (msg: DesktopMessage) => {
      if ('state' in msg) snapshot = msg.state
      else {
        report = msg.report
        // A failed startup can leave a server socket or UI timer running.
        // Give the child a chance to finish teardown before terminating it.
        setTimeout(() => {
          if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
        }, 3000).unref()
      }
    })
    const forward = (signal: NodeJS.Signals) => {
      if (!child.killed) child.kill(signal)
    }
    process.on('SIGTERM', forward)
    process.on('SIGINT', forward)
    const [status, signal] = await new Promise<[number | null, NodeJS.Signals | null]>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', (code, signal) => resolve([code, signal]))
    }).finally(() => {
      process.off('SIGTERM', forward)
      process.off('SIGINT', forward)
    })
    if (!report && (status === 0 || signal === 'SIGTERM' || signal === 'SIGINT' || signal === 'SIGHUP'))
      return
    if (!report) {
      report = abruptReport(snapshot, status, signal)
      saveFailure(report)
    }
  } catch (error) {
    report = desktopReport(error, snapshot)
    saveFailure(report)
  }
  await offerReport(report)
  // Tell the Windows shell that the interactive failure has already been
  // handled. The shell maps this private status back to a normal failure.
  process.exitCode = process.platform === 'win32' ? 73 : 1
}

if (interactive() && !(process.env.BEEZERS_GAME_CHILD === '1' && process.send)) {
  void supervise().catch((error) => {
    failure(error)
    process.exitCode = 1
  })
} else {
  process.on('uncaughtExceptionMonitor', failure)
  void import('./main.js').catch((error) => {
    failure(error)
    process.exitCode = 1
  })
}
