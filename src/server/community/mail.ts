import { createTransport } from 'nodemailer'
import { mkdir, writeFile, readdir, unlink, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Problem } from './db.js'
export type Delivery = {
  kind: 'local' | 'smtp'
  send: (to: string, subject: string, text: string) => Promise<void>
}

export function smtp(options: {
  host: string
  port: number
  from: string
  user?: string
  password?: string
  secure?: boolean
  testLocal?: boolean
}): Delivery {
  const { host, port, from, user, password, secure = port === 465 } = options
  const local = !!options.testLocal && ['127.0.0.1', '::1'].includes(host)
  if (!host || !from || !Number.isInteger(port) || port < 1 || port > 65535 || !!user !== !!password)
    throw Error('Check the Beezers SMTP host, port, sender and optional credentials.')
  const transport = createTransport({
    host,
    port,
    secure,
    auth: user ? { user, pass: password } : undefined,
    requireTLS: !secure && !local,
    ignoreTLS: local,
    tls: { minVersion: 'TLSv1.2' },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 15000,
    disableFileAccess: true,
    disableUrlAccess: true,
  })
  return {
    kind: 'smtp',
    send: async (to, subject, text) => {
      const result = await transport.sendMail({ from, to, subject, text })
      if (!result.accepted.length) throw new Problem('Email delivery failed.', 503)
    },
  }
}

// Local development only. Never expose the outbox as an HTTP endpoint.
export function outbox(folder: string): Delivery {
  return {
    kind: 'local',
    send: async (to, subject, text) => {
      await mkdir(folder, { recursive: true, mode: 0o700 })
      for (const name of await readdir(folder)) {
        if (!/^beezers-[0-9a-f-]+\.eml$/.test(name)) continue
        const path = join(folder, name)
        const info = await stat(path).catch(() => null)
        if (info?.isFile() && Date.now() - info.mtimeMs > 900000) await unlink(path).catch(() => {})
      }
      await writeFile(
        join(folder, 'beezers-' + randomUUID() + '.eml'),
        'To: ' + to + '\nSubject: ' + subject + '\n\n' + text + '\n',
        { mode: 0o600, flag: 'wx' },
      )
    },
  }
}
