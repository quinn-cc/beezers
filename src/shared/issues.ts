export const issuePath = '/api/issues'
export const issueKinds = ['startup', 'crash', 'graphics', 'runtime', 'connection', 'other'] as const
export const issueClients = ['desktop', 'browser', 'phone', 'launcher'] as const
export const issuePlatforms = ['Windows', 'macOS', 'Linux', 'Android', 'iOS', 'Other'] as const
export const issueStages = [
  'launch',
  'assets',
  'module',
  'graphics',
  'server',
  'interface',
  'lobby',
  'join',
  'match',
  'shutdown',
] as const
export type IssueStage = (typeof issueStages)[number]
export type IssueKind = (typeof issueKinds)[number]
export type IssueDevice = {
  client: (typeof issueClients)[number]
  platform: (typeof issuePlatforms)[number]
  release?: string
  arch?: string
  runtime?: string
  renderer?: 'Vulkan' | 'WebGL 2'
  gpu?: string
  graphics?: string
}
export type IssueReport = IssueDevice & {
  schema: 1
  version: string
  revision?: string
  occurred: number
  kind: IssueKind
  stage: IssueStage
  message: string
  code?: string
  stack?: string[]
  note?: string
}
export type IssueSubmission = IssueReport & { nonce: string }
export type IssueSummary = Pick<
  IssueReport,
  'platform' | 'client' | 'kind' | 'version' | 'message' | 'stage'
> & {
  id: string
  received: number
  resolved: number | null
}
export type IssueDetail = { id: string; received: number; resolved: number | null; report: IssueReport }
export type IssueList = { items: IssueSummary[]; next?: number }
export type IssueReader = {
  id: string
  name: string
  created: number
  expires: number
  lastUsed: number | null
}
export type ReaderList = { readers: IssueReader[]; token?: string }
export const readerTokenPattern = /^bz_reports_[a-zA-Z0-9_-]{43}$/

// No log file, environment, URL, profile, chat history or memory dump is an
// input to the report. Filter incidental values in exception text on both ends.
export function issueText(value: string, limit = 640) {
  return value
    .slice(0, 2048)
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\b(?:https?|wss?|file|blob|data):\S+/gi, '[url]')
    .replace(/(?:[A-Za-z]:[\\/]|\\\\|(?:^|\s|['"(=])\/)[^'"\r\n)]*/g, ' [path]')
    .replace(/[^\s@]+@[^\s@]+/g, '[email]')
    .replace(
      /\b(?:bearer|authorization|cookies?|password|passwd|secret|api[_-]?key|[\w-]*token|challenge|callsign)\b["'\s:=]+.+/gi,
      '[private]',
    )
    .replace(/\b(?:session|invite|room|join|code|chat|email)\b["']?\s*(?:[:=]|["']).+/gi, '[private]')
    .replace(/\b(?:room|join|invite|code)\s+(?:code\s+)?(?:is\s+)?[a-z0-9-]{6,12}\b/gi, '[private]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, '[address]')
    .replace(/(?:[a-f\d]{0,4}:){3,7}[\da-f]{0,4}|(?:[a-f\d]{1,4})?::[\da-f]{1,4}/gi, '[address]')
    .replace(/[\w-]{30,}|\b(?:[A-Fa-f0-9]{24}|\d{6,8})\b/g, '[private]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit)
}
