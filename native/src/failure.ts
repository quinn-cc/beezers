import { homedir, release } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { existsSync, writeFileSync, renameSync, mkdirSync, rmSync } from 'node:fs'
import {
  issueText,
  type IssueDevice,
  type IssueStage,
  type IssueSubmission,
} from '../../src/shared/issues.js'
import { issueReport } from '../../src/client/issue-report.js'

export type DesktopState = { stage: IssueStage; device: IssueDevice }
export type DesktopMessage = { state: DesktopState } | { report: IssueSubmission }

// A file's presence is useful for diagnosing loader failures. Neither the
// installation path nor the values of driver overrides leave the process.
export function desktopDevice(): IssueDevice {
  const checks: string[] = []
  if (process.platform === 'win32' && process.env.BEEZERS_BUNDLE) {
    for (const name of ['beezers.node', 'SDL2.dll', 'vulkan-1.dll', 'vcruntime140.dll']) {
      checks.push(
        name + (existsSync(join(process.env.BEEZERS_BUNDLE, name)) ? ' bundled' : ' absent from bundle'),
      )
    }
  }
  for (const key of [
    'VK_DRIVER_FILES',
    'VK_ICD_FILENAMES',
    'SDL_VULKAN_LIBRARY',
    'VK_LAYER_PATH',
    'VK_INSTANCE_LAYERS',
  ]) {
    if (process.env[key]) checks.push(key + ' set')
  }
  return {
    client: 'desktop',
    platform: process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux',
    release: issueText(release(), 80),
    arch: process.arch,
    runtime: 'Node ' + process.versions.node,
    renderer: 'Vulkan',
    graphics: checks.join('. ') || undefined,
  }
}
const state: DesktopState = { stage: 'launch', device: desktopDevice() }
export const currentDevice = () => state.device
function publish(message: DesktopMessage) {
  if (process.env.BEEZERS_GAME_CHILD === '1' && process.connected) {
    try {
      process.send?.(message, () => {})
    } catch {
      /* The supervisor has already closed. */
    }
  }
}
export function desktopStage(stage: IssueStage, info?: { device: string; diagnostics: string }) {
  state.stage = stage
  if (info) {
    state.device.gpu = issueText(info.device, 240)
    state.device.graphics = issueText(
      [state.device.graphics, info.diagnostics].filter(Boolean).join('. '),
      1000,
    )
  }
  publish({ state })
}

const vkErrors: Record<string, string> = {
  '-1': 'OUT_OF_HOST_MEMORY',
  '-2': 'OUT_OF_DEVICE_MEMORY',
  '-3': 'INITIALIZATION_FAILED',
  '-4': 'DEVICE_LOST',
  '-5': 'MEMORY_MAP_FAILED',
  '-6': 'LAYER_NOT_PRESENT',
  '-7': 'EXTENSION_NOT_PRESENT',
  '-8': 'FEATURE_NOT_PRESENT',
  '-9': 'INCOMPATIBLE_DRIVER',
  '-11': 'FORMAT_NOT_SUPPORTED',
  '-1000000000': 'SURFACE_LOST_KHR',
  '-1000001004': 'OUT_OF_DATE_KHR',
}
export function desktopReport(reason: unknown, snapshot = state) {
  const original =
    reason instanceof Error ? reason : Error(typeof reason === 'string' ? reason : 'Unexpected game failure')
  const device = { ...snapshot.device }
  const { stage } = snapshot
  if ('graphics' in original && typeof original.graphics === 'string')
    device.graphics = issueText([device.graphics, original.graphics].filter(Boolean).join('. '), 1000)
  const vk = original.message.match(/\(Vulkan (-?\d+)\)/)?.[1]
  const code = vk
    ? vkErrors[vk]
      ? 'VK_ERROR_' + vkErrors[vk]
      : 'VK_RESULT_' + vk
    : 'code' in original &&
        typeof original.code === 'string' &&
        /^(?:ERR_[A-Z_]+|E[A-Z]+|MODULE_NOT_FOUND)$/.test(original.code)
      ? original.code
      : undefined
  const kind =
    vk || stage === 'graphics'
      ? 'graphics'
      : stage === 'match' || stage === 'lobby' || stage === 'shutdown'
        ? 'runtime'
        : 'startup'
  const report = issueReport(device, stage, kind, original, code)
  if (stage === 'module' && code === 'ERR_DLOPEN_FAILED')
    report.message = issueText(
      'Could not load the desktop renderer or one of its dependencies. ' + report.message,
    )
  else if (code === 'MODULE_NOT_FOUND' || code === 'ENOENT')
    report.message = issueText('A required game file is missing. ' + report.message)
  return report
}

export function abruptReport(state: DesktopState, status: number | null, signal: NodeJS.Signals | null) {
  const code =
    signal ||
    (process.platform === 'win32'
      ? '0x' + ((status ?? 1) >>> 0).toString(16).padStart(8, '0')
      : 'EXIT_' + (status ?? 1))
  return issueReport(
    state.device,
    state.stage,
    'crash',
    'The game process stopped unexpectedly during ' + state.stage + ' (' + code + ').',
    code,
  )
}

export function exitReport(state: DesktopState, status: number | null, signal: NodeJS.Signals | null) {
  if (signal === 'SIGTERM' || signal === 'SIGINT' || signal === 'SIGHUP') return
  if (status !== 0) return abruptReport(state, status, signal)
  // An interactive game reports shutdown even when the player quits during
  // startup. A clean process exit before the menu can still be a failed boot.
  if (['lobby', 'join', 'match', 'shutdown'].includes(state.stage)) return
  return issueReport(
    state.device,
    state.stage,
    'startup',
    'Beezers closed before the main menu could open.',
    'ERR_EARLY_EXIT',
  )
}

export function saveFailure(report: IssueSubmission) {
  const { nonce: _, ...details } = report
  const trace = report.stack?.map((line) => '    at ' + line).join('\n')
  const body = [
    new Date(report.occurred).toISOString(),
    report.message,
    trace,
    JSON.stringify(details, null, 2),
    '',
  ]
    .filter((v) => v !== undefined)
    .join('\n')
  let log = '',
    temporary = ''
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
    temporary = join(folder, randomUUID() + '.tmp')
    writeFileSync(temporary, body, { flag: 'wx', mode: 0o600 })
    const path = join(folder, 'last-error.log')
    renameSync(temporary, path)
    log = path
  } catch {
    if (temporary)
      try {
        rmSync(temporary, { force: true })
      } catch {
        /* Read-only profile. */
      }
  }
  console.error('Beezers could not continue. ' + report.message + (log ? '\nError log saved to ' + log : ''))
  return log
}

let reported = false
export function failure(reason: unknown) {
  if (reported) return
  reported = true
  const report = desktopReport(reason)
  saveFailure(report)
  publish({ report })
}
