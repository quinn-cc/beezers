import type { IncomingMessage, ServerResponse } from 'node:http'
import { readForm } from '../../src/server/community/portal.js'
import { submission } from '../../src/server/community/issues.js'
import { sendIssue, IssueDeliveryError } from '../../src/client/issue-report.js'

// The menu runs in a local document restricted by connect-src 'self'.
// This route has no access to the current game endpoint or its credentials.
export async function forwardIssue(
  req: IncomingMessage,
  res: ServerResponse,
  host: string,
  view: string,
  send = sendIssue,
) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Type', 'application/json')
  if (
    req.method !== 'POST' ||
    req.headers.host !== host ||
    req.headers.origin !== 'http://' + host ||
    req.headers['x-beezers-view'] !== view
  )
    return res.writeHead(403).end('{}')
  try {
    const report = submission.parse(await readForm(req, 'issue'))
    const id = await send(report)
    return res.writeHead(201).end(JSON.stringify({ id }))
  } catch (error) {
    return res.writeHead(error instanceof IssueDeliveryError ? error.status : 400).end('{}')
  }
}
