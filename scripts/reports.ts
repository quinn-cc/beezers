import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { publicArena } from '../src/shared/lan.js'
import { readerTokenPattern, type IssueDetail, type IssueList } from '../src/shared/issues.js'

const help = `Read private Beezers issue reports using BEEZERS_REPORTS_TOKEN.
  npm run --silent reports -- [--state open|resolved|all] [--search text] [--before cursor] [--full]
  npm run --silent reports -- <receipt>

The default page lists up to 25 open reports, newest first.
Use the next value with --before for older reports. --full includes diagnostics.
The site owner can issue a read-only credential under Community → Admins.`

// Never take credentials in arguments or accept a destination from a report,
// a redirect, a remote arena or an environment-specified URL.
export async function pullReports(args: string[], token: string, request = fetch) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      state: { type: 'string', default: 'open' },
      search: { type: 'string' },
      before: { type: 'string' },
      full: { type: 'boolean' },
    },
  })
  if (!readerTokenPattern.test(token)) throw Error('Set BEEZERS_REPORTS_TOKEN to an issue reader credential.')
  const valid = (id: string) => /^[a-f0-9]{24}$/.test(id)
  if (positionals.length > 1 || (positionals.length && !valid(positionals[0])))
    throw Error('Expected a report receipt.')
  const params = new URLSearchParams({ state: values.state })
  if (values.search) params.set('q', values.search)
  if (values.before) params.set('before', values.before)
  const get = async <T>(suffix: string): Promise<T> => {
    const res = await request(publicArena + '/api/community/issues' + suffix, {
      headers: { Authorization: 'Bearer ' + token },
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok)
      throw Error(
        res.status === 401
          ? 'The issue reader is invalid, expired or revoked.'
          : 'Could not read reports (HTTP ' + res.status + ').',
      )
    return res.json()
  }
  const detail = (id: string) => {
    if (!valid(id)) throw Error('Invalid report receipt.')
    return get<IssueDetail>('/' + id)
  }
  if (positionals.length) return detail(positionals[0])
  const result = await get<IssueList>('?' + params.toString())
  if (!values.full) return result
  const items = []
  for (const row of result.items) items.push(await detail(row.id))
  return { items, next: result.next }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  if (args.includes('--help')) console.log(help)
  else {
    try {
      const result = await pullReports(args, process.env.BEEZERS_REPORTS_TOKEN ?? '')
      console.log(JSON.stringify(result, null, 2))
    } catch (error) {
      console.error(
        error instanceof Error && !(error instanceof TypeError) && !(error instanceof SyntaxError)
          ? error.message
          : 'Could not read reports. Check your connection and options.',
      )
      process.exitCode = 1
    }
  }
}
