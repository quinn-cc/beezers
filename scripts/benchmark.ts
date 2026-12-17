import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { WebSocket } from 'ws'
import { loadCatalog } from '../src/server/catalog.js'
import { neutral, PROTOCOL, type JoinRequest } from '../src/shared/types.js'
import { decode } from '../src/shared/wire.js'

// Only connects to a disposable, local host on an ephemeral port. The host
// and simulated drivers use separate processes so neither shares a JS loop.
const server = spawn(process.execPath, ['--import', 'tsx', 'src/server/main.ts'], {
  env: { ...process.env, HOST: '127.0.0.1', PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const { catalog } = loadCatalog()
const sockets: WebSocket[] = []
async function exercise(
  url: string,
  size: number,
  humans: number,
  seconds: number,
  difficulty = catalog.defaults.difficulty,
) {
  const pings: number[] = []
  const startTicks: number[] = [],
    endTicks: number[] = []
  const names = Object.keys(catalog.models)
  const base = catalog.defaults
  let code = '',
    bytes = 0,
    frames = 0,
    inputs = 0,
    active = false
  for (let i = 0; i < humans; i++) {
    const socket = new WebSocket(url)
    sockets.push(socket)
    const packet: JoinRequest = {
      op: 'join',
      version: PROTOCOL,
      revision: catalog.revision,
      action: i ? 'join' : 'create',
      code: i ? code : undefined,
      rules: i ? undefined : { ...base, capacity: size, fill: size, difficulty },
      model: names[i % names.length],
      name: 'Test ' + i,
      team: base.teams[i % base.teams.length],
    }
    await once(socket, 'open')
    const joined = once(socket, 'message')
    socket.on('message', (raw, binary) => {
      const msg = decode(binary ? (raw as Buffer) : raw.toString())
      if (!active) return
      if (msg.op === 'frame') {
        bytes += (raw as Buffer).byteLength
        frames++
        startTicks[i] ??= msg.frame.tick
        endTicks[i] = msg.frame.tick
        assert.equal(msg.frame.pilots.length, size)
      }
      if (msg.op === 'pong') pings.push(performance.now() - msg.time)
    })
    socket.send(JSON.stringify(packet))
    const [data] = await joined
    const reply = JSON.parse(data.toString())
    assert.equal(reply.op, 'welcome')
    socket.send(JSON.stringify({ ...neutral(), op: 'input', seq: 1, identify: true }))
    code = reply.code
  }
  await delay(3100)
  active = true
  const start = performance.now()
  let seq = 1
  const timer = setInterval(() => {
    seq++
    for (const [i, s] of sockets.entries()) {
      const payload = JSON.stringify({
        ...neutral(),
        op: 'input',
        seq,
        drive: (seq + i * 37) % 212 < 166 ? 1 : -0.64,
        turn: Math.sin(i + seq * 0.039) * 0.68,
        fire: true,
        dash: seq % 121 === i,
        jump: seq % 80 === i,
      })
      inputs += payload.length
      s.send(payload)
      if (seq % 30 === i) s.send(JSON.stringify({ op: 'ping', time: performance.now() }))
    }
  }, 1000 / 30)
  await delay(seconds * 1000)
  const duration = (performance.now() - start) / 1000
  active = false
  clearInterval(timer)
  pings.sort((a, b) => a - b)
  const ticks = endTicks.map((value, i) => value - startTicks[i])
  const steps = (Math.min(...ticks) + 3) / duration
  const snapshots = frames / humans / duration
  const downlink = bytes / 1024 / humans / duration
  console.log(
    JSON.stringify({
      drivers: size,
      difficulty,
      humans,
      bots: size - humans,
      seconds: +duration.toFixed(2),
      ticksPerSecond: +steps.toFixed(2),
      snapshotsPerSecond: +snapshots.toFixed(2),
      uploadKiBpsPerDriver: +(inputs / 1024 / humans / duration).toFixed(2),
      downloadKiBpsPerDriver: +downlink.toFixed(2),
      hostPayloadMbps: +((bytes * 8) / 1e6 / duration).toFixed(2),
      loopbackP95ms: +pings[Math.floor(pings.length * 0.95)].toFixed(2),
    }),
  )
  assert.equal(ticks.length, humans)
  assert.ok(sockets.every((s) => s.readyState === WebSocket.OPEN))
  assert.ok(steps > 50 && snapshots > 17, 'The simulation fell behind')
  for (const s of sockets.splice(0)) s.close()
}
try {
  const [line] = await once(server.stdout, 'data')
  const port = String(line).match(/127\.0\.0\.1:(\d+)/)?.[1]
  assert.ok(port)
  const address = 'ws://127.0.0.1:' + port + '/arena'
  await exercise(address, 8, 2, 10)
  await exercise(address, 24, 2, 15, 'neural')
  await exercise(address, 24, 24, 10)
} finally {
  for (const s of sockets) s.terminate()
  server.kill('SIGTERM')
  if (server.exitCode === null) await once(server, 'exit')
}
