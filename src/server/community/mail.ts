import { createTransport } from 'nodemailer'
import { mkdir, writeFile, readdir, unlink, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID, createPrivateKey, randomBytes, createHash, sign } from 'node:crypto'
import { Problem } from './db.js'
export type Message = { mode: 'register' | 'reset'; code: string } | { mode: 'missing' | 'exists' }
export type Delivery = {
  kind: 'local' | 'smtp' | 'ses'
  send: (to: string, subject: string, text: string, message?: Message) => Promise<void>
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
// The external mail function accepts only the four account templates. No AWS
// secret or ability to sign in as a player is delegated to the mailer.
export function sesRelay(url: string, privateKey: string, request: typeof fetch = fetch): Delivery {
  if (!/^https:\/\/[a-z0-9]{10}\.execute-api\.[a-z0-9-]+\.amazonaws\.com\/v1\/deliver$/.test(url))
    throw Error('Invalid verification service URL.')
  if (!privateKey) throw Error('Missing verification service key.')
  const key = createPrivateKey({ key: Buffer.from(privateKey, 'base64'), type: 'pkcs8', format: 'der' })
  if (key.asymmetricKeyType !== 'ed25519') throw Error('Invalid verification service key.')
  return {
    kind: 'ses',
    send: async (to, _subject, _text, message) => {
      if (!message) throw new Problem('Missing account message.', 503)
      const body = JSON.stringify({ to, ...message })
      const stamp = String(Date.now()),
        nonce = randomBytes(16).toString('base64url')
      const hash = createHash('sha256').update(body).digest('hex')
      const sig = sign(
        null,
        Buffer.from('beezers-mail/v1\n' + stamp + '\n' + nonce + '\n' + hash),
        key,
      ).toString('base64url')
      const response = await request(url, {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(12000),
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'X-Beezers-Auth': ['v1', stamp, nonce, hash, sig].join('.'),
        },
      })
      await response.body?.cancel()
      if (response.status !== 202) throw new Problem('Email delivery failed.', 503)
    },
  }
}
