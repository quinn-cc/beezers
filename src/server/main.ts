import { publisher } from './directory.js'
import { portalOptions } from './community/portal.js'
import { createHost } from './host.js'
import { networkInterfaces } from 'node:os'

const development = process.argv.includes('--dev')
const announce = !development && (process.argv.includes('--lan') || process.env.BEEZERS_LAN === '1')
const hostname = process.env.HOST ?? (announce ? '0.0.0.0' : '127.0.0.1')
const port = Number(process.env.PORT ?? (development ? 5173 : 4173))
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid PORT')
const host = await createHost({
  development,
  community: portalOptions(hostname),
  lan: { announce, label: process.env.BEEZERS_SERVER_NAME },
})
let stopListing: (() => void) | undefined
try {
  const listening = await host.listen(port, hostname)
  if (!development) stopListing = publisher(host.rooms)
  const local =
    hostname === '0.0.0.0' ? '127.0.0.1' : hostname.includes(':') ? '[' + hostname + ']' : hostname
  console.log(
    'Beezers · http://' + local + ':' + listening + ' · ' + (development ? 'development' : 'production'),
  )
  if (hostname === '0.0.0.0') {
    for (const list of Object.values(networkInterfaces()))
      for (const n of list ?? []) {
        if (!n.internal && n.family === 'IPv4') console.log('Network · http://' + n.address + ':' + listening)
      }
  }
} catch (e) {
  await host.close()
  throw e
}
for (const event of ['SIGINT', 'SIGTERM'] as const)
  process.once(event, async () => {
    stopListing?.()
    await host.close()
    process.exit(0)
  })
