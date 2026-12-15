import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { spawn } from 'node:child_process'

// A user launching from Files has no terminal. Persist only the last fault,
// never the launch arguments, environment, invite code or chat.
let reported = false
export function failure(reason: unknown) {
  if (reported) return
  reported = true
  const error = reason instanceof Error ? reason : Error(String(reason))
  const message = error.message.slice(0, 1000).replace(/https?:\/\/[^\s"'<>]+/g, '[server]')
  const summary = /Cannot find module|MODULE_NOT_FOUND|ENOENT/.test(message)
    ? 'A game file is missing. Keep Beezers with its extracted libraries, art and shaders.\n\n' + message
    : message
  let hint = ''
  try {
    const folder = join(
      process.env.XDG_STATE_HOME ||
        (process.platform === 'win32' && process.env.LOCALAPPDATA) ||
        (process.platform === 'darwin'
          ? join(homedir(), 'Library/Logs')
          : join(homedir(), '.local', 'state')),
      'Beezers',
    )
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    const log = join(folder, 'last-error.log')
    const staging = join(folder, randomUUID() + '.tmp')
    const trace =
      error.stack
        ?.split('\n')
        .filter((line) => /^\s+at /.test(line))
        .slice(0, 18)
        .join('\n') ?? ''
    writeFileSync(staging, [new Date().toISOString(), summary, trace, ''].join('\n'), {
      flag: 'wx',
      mode: 0o600,
    })
    renameSync(staging, log)
    hint = '\n\nError log saved to ' + log
  } catch {
    /* Read-only profiles can still see the error. */
  }
  console.error('Beezers could not continue. ' + summary + hint)
  if (
    !process.stderr.isTTY &&
    (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) &&
    !process.argv.some((arg) =>
      ['--info', '--hidden', '--offscreen', '--frames', '--benchmark', '--capture'].includes(arg),
    ) &&
    !process.env.BEEZERS_NO_DIALOG &&
    !process.env.SKYTREADS_NO_DIALOG
  ) {
    const dialog = spawn(
      'zenity',
      ['--error', '--no-markup', '--width=440', '--title=Beezers', '--text=' + summary.slice(0, 540) + hint],
      { detached: true, stdio: 'ignore' },
    )
    dialog.once('error', () => {})
    dialog.unref()
  }
}
// Covers early failures during native module loading as well as main().
process.on('uncaughtExceptionMonitor', failure)
