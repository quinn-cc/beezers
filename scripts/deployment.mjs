import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { connect } from 'node:tls'
import { execFileSync, spawnSync } from 'node:child_process'
import { request } from 'node:https'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from 'esbuild'
import { WebSocket } from 'ws'

const desktop = process.argv.includes('--desktop')
const id = 'beezers-check-' + randomBytes(5).toString('hex')
const dir = mkdtempSync(join(tmpdir(), id))
const path = (name) => join(dir, name)
const bytes = () => randomBytes(24).toString('base64url')
const tcp = async () => {
  const socket = createServer()
  socket.listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return port
}
const port = await tcp()
const origin = 'https://localhost:' + port
const env = { ...process.env }
for (const name of Object.keys(env)) if (/^(BEEZERS_|COMPOSE_)/.test(name)) delete env[name]
Object.assign(env, {
  BEEZERS_PUBLIC_ORIGIN: origin,
  BEEZERS_HTTPS_PORT: String(port),
  BEEZERS_HTTP_PORT: String(await tcp()),
  BEEZERS_DOMAIN: 'localhost',
  BEEZERS_BIND: '127.0.0.1',
  BEEZERS_SMTP_HOST: 'mailbox',
  BEEZERS_MAIL_FROM: 'server@beezers.test',
  BEEZERS_OWNER_NAME: 'Merlin',
  BEEZERS_OWNER_EMAIL: 'merlin@example.test',
})
const files = [
  'compose',
  '-p',
  id,
  '--env-file',
  path('empty.env'),
  '-f',
  resolve('deploy/compose.yaml'),
  '-f',
  path('check.yaml'),
]
const docker = (args, show = false) =>
  execFileSync('docker', [...files, ...args], {
    env,
    encoding: 'utf8',
    stdio: ['ignore', show ? 'inherit' : 'pipe', 'inherit'],
    timeout: 480000,
  })
let running = false
let ca
const send = (route, data, extras = {}, native = false) =>
  new Promise((resolve, reject) => {
    const req = request(
      origin + route,
      {
        ca,
        family: 4,
        method: data ? 'POST' : 'GET',
        timeout: 12000,
        headers: {
          ...(native ? { 'X-Beezers-Native': '1' } : { Origin: origin }),
          ...(data ? { 'X-Beezers': 'account', 'Content-Type': 'application/json' } : {}),
          ...extras,
        },
      },
      (res) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('error', reject)
        res.on('end', () => {
          try {
            const type = res.headers['content-type']?.split(';')[0]
            const body = Buffer.concat(chunks)
            const result = type === 'application/zip' ? body : body.toString('utf8')
            resolve({
              status: res.statusCode,
              headers: res.headers,
              body: type === 'application/json' ? JSON.parse(result) : result,
            })
          } catch (e) {
            reject(e)
          }
        })
      },
    )
    req.on('error', reject)
    req.on('timeout', () => req.destroy(Error('Timeout requesting ' + route)))
    req.end(data instanceof Uint8Array ? data : data ? JSON.stringify(data) : undefined)
  })
async function reviewExample(web) {
  const example = await send('/examples/afterglow.beezers.zip')
  assert.equal(example.status, 200)
  assert.ok(Buffer.isBuffer(example.body), 'Serve the complete Afterglow package as application/zip')
  assert.ok(example.body.length > 0 && example.body.length <= 2 * 1024 * 1024)
  const url = '/api/community/mods'
  const result = await send(url + '/submit', example.body, { ...web, 'Content-Type': 'application/zip' })
  assert.equal(result.status, 201, result.body.error)
  const hash = result.body.sha256
  const download = () => send('/api/mods/' + hash, undefined, { 'X-Beezers-Client': 'desktop' }, true)
  assert.equal((await download()).status, 404)
  const owner = await send('/api/account/register', {
    name: env.BEEZERS_OWNER_NAME,
    email: env.BEEZERS_OWNER_EMAIL,
    password: bytes(),
  })
  assert.equal(owner.status, 200, owner.body.error)
  const auth = await send('/api/account/verify', {
    challenge: owner.body.challenge,
    code: docker(['exec', '-T', 'mailbox', 'cat', '/tmp/pin']).trim(),
  })
  assert.equal(auth.status, 200, auth.body.error)
  assert.equal(auth.body.player.role, 'owner')
  const reviewer = { Cookie: auth.headers['set-cookie'][0].split(';')[0] }
  const detail = await send(url + '?submission=' + result.body.id, undefined, reviewer)
  assert.equal(detail.status, 200, detail.body.error)
  assert.equal(detail.body.author, 'Rivet')
  assert.equal(createHash('sha256').update(detail.body.payload).digest('hex'), hash)
  const decision = { op: 'approve', ...result.body }
  assert.equal((await send(url, decision, web)).status, 403)
  const publish = await send(url, decision, reviewer)
  assert.equal(publish.status, 200, publish.body.error)
  assert.equal((await download()).body.id, 'afterglow')
  console.log('Verified package upload, quarantine, independent review and download over HTTPS.')
  return hash
}
const waitForSite = async () => {
  for (let i = 0; i < 50; i++) {
    const health = await send('/health').catch(() => null)
    if (health?.status === 200 && health?.body?.status === 'up') return health.body
    await delay(450)
  }
  throw Error('The HTTPS host is unavailable.')
}
// Run the installed client and Chromium against the same isolated HTTPS
// gateway as the protocol checks. Pin only the verified leaf key for this
// browser. Node and the desktop client use the fixture CA for this run.
async function driveDesktop(cert) {
  const tls = connect({ host: '127.0.0.1', servername: 'localhost', ca, port })
  tls.setTimeout(10000, () => tls.destroy(new Error('Timed out reading the gateway certificate')))
  let key
  try {
    await once(tls, 'secureConnect')
    assert(tls.authorized)
    const der = tls.getPeerX509Certificate().publicKey.export({ type: 'spki', format: 'der' })
    key = createHash('sha256').update(der).digest('base64')
  } finally {
    tls.destroy()
  }
  const fixture = JSON.stringify({ origin, key, mailbox: docker(['ps', '-q', 'mailbox']).trim() })
  execFileSync(process.execPath, ['--import', 'tsx', 'native/test.ts', '--deployed-lobby', fixture], {
    env: {
      ...env,
      NODE_EXTRA_CA_CERTS: cert,
      ACCOUNT: '1',
      LOBBY: '1',
      MENU: '',
      SWITCH: '',
      DRIVE: '',
    },
    stdio: 'inherit',
    timeout: 150000,
  })
}

const sockets = []
async function joinGame(headers, join) {
  const ws = new WebSocket(origin.replace('https', 'wss') + '/arena', {
    ca,
    family: 4,
    headers,
    handshakeTimeout: 8000,
  })
  sockets.push(ws)
  const welcome = once(ws, 'message', { signal: AbortSignal.timeout(9000) })
  await once(ws, 'open')
  ws.send(JSON.stringify(join))
  const reply = JSON.parse((await welcome)[0].toString())
  assert.equal(reply.op, 'welcome', reply.message)
  return reply
}
try {
  // Use a private test CA for a disposable SMTP sink. No provider or real address is contacted.
  writeFileSync(path('empty.env'), '')
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-subj',
      '/CN=mailbox',
      '-addext',
      'subjectAltName=DNS:mailbox',
      '-keyout',
      path('mail.key'),
      '-out',
      path('mail.crt'),
      '-days',
      '1',
    ],
    { stdio: 'ignore' },
  )
  await build({
    stdin: {
      contents: `
   const {SMTPServer}=require('smtp-server')
   const fs=require('node:fs')
   const server=new SMTPServer({
      key:fs.readFileSync('/fixture/mail.key'),cert:fs.readFileSync('/fixture/mail.crt'),
      disabledCommands:['AUTH'],authOptional:true,
      onData(stream,session,done){
        let text=''
        stream.on('data',d=>text+=d)
        stream.on('end',()=>{
          const names=['rivet','raven','cedar','river','merlin']
          if(!session.secure||!names.some(n=>session.envelope.rcptTo[0]?.address===n+'@example.test'))return done(new Error('Unexpected delivery'))
          const pin=text.match(/^Use (\\d{6}|\\d{8}) to /m)?.[1]
          if(!pin)return done(new Error('Code missing'))
          fs.writeFileSync('/tmp/pin',pin)
          done()
        })
      }
   })
   server.listen(587,'0.0.0.0')
 `,
      resolveDir: process.cwd(),
    },
    platform: 'node',
    target: 'node22',
    bundle: true,
    outfile: path('inbox.cjs'),
  })
  writeFileSync(
    path('check.yaml'),
    `services:
  game:
    image: ${id}:local
    environment:
      NODE_EXTRA_CA_CERTS: /run/mail.crt
    volumes:
      - "${path('mail.crt')}:/run/mail.crt:ro"
  mailbox:
    image: node:22-bookworm-slim
    command: ["node", "/fixture/inbox.cjs"]
    volumes:
      - "${dir}:/fixture:ro"
    networks: [game]
`,
  )
  running = true
  docker(['up', '-d', '--build', '--wait', '--wait-timeout', '120'], true)
  const cert = path('root.crt')
  docker(['cp', 'web:/data/caddy/pki/authorities/local/root.crt', cert])
  ca = readFileSync(cert)
  const health = await waitForSite()
  assert.equal(health.community, true)
  assert.equal((await send('/api/lan', { kind: 'status' })).status, 404)
  assert.equal((await send('/api/sounds')).status, 404)
  assert.match((await send('/community/')).body, /Community · Beezers/)
  const session = await send('/api/account/session')
  assert.equal(session.body.secure, true)
  assert.equal(session.body.delivery, 'smtp')
  assert.equal(
    (await send('/api/account/session', undefined, { Origin: 'https://wrong.example' })).status,
    403,
  )
  console.log('HTTPS, origin checks and isolation of local-only routes passed.')
  const password = bytes()
  const pilot = { name: 'Rivet', email: 'rivet@example.test', password }
  const requested = await send('/api/account/register', pilot)
  assert.equal(requested.status, 200, requested.body.error)
  const verification = docker(['exec', '-T', 'mailbox', 'cat', '/tmp/pin']).trim()
  assert.match(verification, /^\d{8}$/)
  const signup = await send('/api/account/verify', {
    challenge: requested.body.challenge,
    code: verification,
  })
  assert.equal(signup.status, 200, signup.body.error)
  const cookie = signup.headers['set-cookie']?.[0] ?? ''
  if (!cookie.startsWith('__Host-beezers=') || !cookie.includes('HttpOnly') || !cookie.includes('Secure'))
    throw Error('Expected a protected host cookie')
  const web = { Cookie: cookie.split(';')[0] }
  const crew = await send(
    '/api/community/groups',
    { action: 'create', name: 'Night crew', role: 'admin' },
    web,
  )
  assert.equal(crew.body[0]?.name, 'Night crew')
  assert.equal(
    (await send('/api/community/forum', { action: 'new', title: 'Windward', body: 'Friday at six' }, web))
      .status,
    200,
  )
  console.log('Verified private STARTTLS delivery, registration, room group and forum.')
  const hash = await reviewExample(web)
  docker(['restart', 'game'], true)
  await waitForSite()
  assert.equal((await send('/api/account/session', undefined, web)).body.player.name, 'Rivet')
  assert.equal((await send('/api/community/groups', undefined, web)).body[0].name, 'Night crew')
  assert.equal((await send('/api/community/forum')).body.topics[0].title, 'Windward')
  assert.equal((await send('/api/mods')).body.find((info) => info.id === 'afterglow')?.sha256, hash)
  const identity = await send('/api/account/login', { login: pilot.name, password }, {}, true)
  assert.equal(identity.status, 200, identity.body.error)
  const native = { 'X-Beezers-Native': '1', Authorization: 'Bearer ' + identity.body.token }
  assert.equal((await send('/api/community/groups', undefined, native, true)).status, 403)
  const c = (await send('/api/catalog')).body
  const base = {
    op: 'join',
    version: health.protocol,
    revision: c.revision,
    team: c.defaults.teams[0],
    model: 'comet',
  }
  const first = await joinGame(native, {
    ...base,
    name: 'Guest',
    action: 'create',
    rules: { ...c.defaults, fill: 0 },
  })
  assert.equal(first.frame.pilots[0].name, pilot.name)
  const next = await joinGame(
    { Origin: origin },
    { ...base, name: 'Skipper', action: 'join', code: first.code },
  )
  assert.equal(next.frame.pilots.length, 2)
  console.log('Verified restart persistence and two WSS clients in one live game behind Caddy.')
  const forgot = await send('/api/account/forgot', { email: pilot.email })
  assert.equal(forgot.status, 200, forgot.body.error)
  const code = docker(['exec', '-T', 'mailbox', 'cat', '/tmp/pin']).trim()
  assert.match(code, /^\d{6}$/)
  const verified = await send('/api/account/verify-reset', { challenge: forgot.body.challenge, code })
  assert.equal(verified.status, 200, verified.body.error)
  assert.equal(verified.headers['set-cookie'], undefined)
  const replacement = bytes()
  const change = { resetToken: verified.body.resetToken, password: replacement, confirmPassword: replacement }
  assert.equal((await send('/api/account/reset', { ...change, confirmPassword: password })).status, 400)
  const reset = await send('/api/account/reset', change)
  assert.equal(reset.status, 200, reset.body.error)
  assert.equal(reset.body.player, null)
  assert.equal((await send('/api/account/session', undefined, web)).body.player, null)
  assert.equal((await send('/api/account/session', undefined, native, true)).body.player, null)
  assert.equal((await send('/api/account/reset', change)).status, 410)
  const login = await send('/api/account/login', { login: pilot.email, password: replacement })
  assert.equal(login.body.player?.name, pilot.name)
  console.log('Verified six-digit SMTP reset, matching passwords, session revocation and fresh sign-in.')
  if (desktop) {
    for (const socket of sockets) socket.terminate()
    await driveDesktop(cert)
  }
} finally {
  for (const socket of sockets) socket.terminate()
  if (running) {
    try {
      docker(['down', '--volumes', '--remove-orphans'], true)
    } finally {
      // The test image is uniquely named. Never remove another deployment's containers or volumes.
      spawnSync('docker', ['image', 'rm', id + ':local'], { stdio: 'ignore', timeout: 20000 })
    }
  }
  rmSync(dir, { force: true, recursive: true })
}
