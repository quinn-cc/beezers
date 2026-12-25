import stamp from '../shared/build.json' with { type: 'json' }
import { gameVersion } from '../shared/version.mjs'
import { publicArena } from '../shared/lan.js'

import {
  issuePath,
  issueText,
  type IssueDevice,
  type IssueStage,
  type IssueKind,
  type IssueSubmission,
} from '../shared/issues.js'

// Keep function and bundle coordinates, never arbitrary source text, URL
// parameters, source directories or an error's custom attached properties.
export function issueStack(error: unknown) {
  const stack = error instanceof Error ? error.stack : undefined
  if (typeof stack !== 'string') return
  const frames: string[] = []
  for (const line of stack.slice(0, 8192).split('\n')) {
    const match = line.match(
      /(?:^|\s|[(/\\@])([\w.-]{1,96}\.(?:[cm]?js|tsx?)):(\d{1,10})(?::(\d{1,10}))?\)?\s*$/,
    )
    if (!match) continue
    const fn = line.match(/^\s*(?:at )?([\w.$<>]{1,64})(?: \(|@)/)?.[1]
    frames.push(
      issueText((fn ? fn + ' ' : '') + match[1], 130) + ':' + match[2] + (match[3] ? ':' + match[3] : ''),
    )
    if (frames.length === 12) break
  }
  return frames.length ? frames : undefined
}

export function issueReport(
  device: IssueDevice,
  stage: IssueStage,
  kind: IssueKind,
  reason: unknown,
  code?: string,
): IssueSubmission {
  const error = reason instanceof Error ? reason : undefined
  const message = issueText(error?.message || (typeof reason === 'string' ? reason : '')) || 'Unknown error'
  return {
    ...device,
    schema: 1,
    nonce: Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) =>
      v.toString(16).padStart(2, '0'),
    ).join(''),
    version: gameVersion,
    revision: /^[a-f0-9]{7,64}$/.test(stamp.revision) ? stamp.revision.slice(0, 12) : undefined,
    occurred: Date.now(),
    kind,
    stage,
    message,
    code,
    stack: issueStack(error),
  }
}

export class IssueDeliveryError extends Error {
  constructor(
    message: string,
    readonly status = 503,
  ) {
    super(message)
  }
}
export async function sendIssue(report: IssueSubmission, target = publicArena, view?: string) {
  let response: Response
  try {
    response = await fetch(target + issuePath, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        'X-Beezers': 'issue',
        ...(view ? { 'X-Beezers-View': view } : {}),
      },
      body: JSON.stringify(report),
      signal: AbortSignal.timeout(12000),
    })
  } catch {
    throw new IssueDeliveryError('Could not reach the report service. Check your connection and try again.')
  }
  if (response.status === 429)
    throw new IssueDeliveryError('Too many reports. Please wait ten minutes and try again.', 429)
  if (response.ok) {
    const result = await response.json().catch(() => null)
    if (typeof result?.id === 'string' && /^[a-f0-9]{24}$/.test(result.id)) return result.id as string
  }
  throw new IssueDeliveryError('Report delivery could not be confirmed. Please try again later.')
}
