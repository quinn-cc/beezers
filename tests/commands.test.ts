import assert from 'node:assert/strict'
import { test } from 'node:test'
import { catalog } from './fixture.js'
import { pilot, setup } from './network-fixture.js'
import { CommandAPI, parseCommand, CommandError, wildcard, type CommandInfo } from '../src/shared/commands.js'
import { Measurements } from '../src/server/commands/network.js'
import { BanBook } from '../src/server/commands/moderation.js'
import { createRegistry } from '../src/server/commands/console.js'
import { CommandPack } from '../src/server/commands/pack.js'
import { HZ, teamFlagCode } from '../src/shared/types.js'
import type { Client } from '../src/server/rooms.js'

const create = { ...pilot, action: 'create', rules: { ...catalog.defaults, fill: 0 } } as const
const demo: CommandInfo = {
  name: 'hello',
  aliases: ['hi'],
  handler: 'test',
  level: 'admin',
  category: 'Custom',
  summary: 'A private command.',
  scope: 'room',
}
const defaults =
  '? ban banlist bind checkip clientquery cmds countdown date debug diff dumpvars flag flaghistory forceradar gameover grouplist groupperms handicap help highlight hostban hostbanlist hostunban idban idbanlist idlestats idletime idlist idunban jitterdrop jitterwarn kick kill lagdrop lagstats lagwarn listplugins loadplugin localset masterban me modcount msg mute mutelist owner packetlossdrop packetlosswarn part password playerlist poll quit record reload removegroup replay report reset retexture roampos savemsgs saveworld say sendhelp serverdebug serverquery set setgroup showgroup showperms shutdownserver silence superkill time unban unloadplugin unmute unsilence uptime veto viewreports vote'.split(
    ' ',
  )
type Peer = Awaited<ReturnType<Awaited<ReturnType<typeof setup>>['join']>>
async function request(peer: Peer, line: string, pattern: RegExp) {
  peer.send({ op: 'command', line })
  return peer.next('notice', (m) => m.lines.some((row) => pattern.test(row)))
}

test('Quick Play gives one pilot room commands without exposing a join code or granting access elsewhere', async (t) => {
  const { base, host, join } = await setup()
  t.after(() => host.close())
  const a = await join({ ...pilot, action: 'quick' })
  const b = await join({ ...pilot, action: 'quick' })
  const first = await a.next('welcome')
  const second = await b.next('welcome')
  assert.notEqual(first.code, second.code)
  for (const hello of [first, second]) {
    assert.ok(hello.quick && hello.private)
    assert.equal(hello.rules.minutes, catalog.defaults.minutes)
    assert.equal(hello.frame.stage, 'play')
    assert.equal(hello.console?.level, 'owner')
    assert.equal(hello.frame.pilots.filter((p) => !p.bot).length, 1)
    assert.equal(hello.frame.pilots.length, hello.rules.fill)
    assert.equal((await fetch(base + '/api/rooms/' + hello.code)).status, 404)
  }
  assert.ok((await fetch(base + '/api/rooms').then((r) => r.json())).every((s: { idle: boolean }) => s.idle))
  for (const action of ['join', 'watch'] as const) {
    const outsider = await join({ ...pilot, action, code: first.code })
    assert.match((await outsider.next('error')).message, /not found/i)
  }
  await request(a, '/set _respawnTime 3', /_respawnTime = 3/)
  assert.equal((await a.next('settings')).physics.respawn, 3)
  assert.equal(host.rooms.rooms.get(second.code)!.match.catalog.physics.respawn, 2)
  const outside = await join(pilot)
  const other = await outside.next('welcome')
  assert.equal(other.console?.level, 'player')
  assert.equal(other.settings?.physics.respawn, 2)
  await request(outside, '/set _respawnTime 4', /owner access/)
})

test('command grammar, wildcards, removable capabilities and built-in coverage', () => {
  assert.deepEqual(parseCommand(' /MSG   "Blue Goose" "a \\"quote\\"" '), {
    command: 'msg',
    raw: '"Blue Goose" "a \\"quote\\""',
    args: ['Blue Goose', 'a "quote"'],
  })
  assert.throws(() => parseCommand('/x "unclosed'), CommandError)
  assert.throws(() => parseCommand('/x\ny'), CommandError)
  assert.ok(wildcard('Dragonfly', 'D*?Ly'))
  assert.ok(!wildcard('f', '.'))
  const api = new CommandAPI<number>()
  api.provide('test', ({ context, args }) => args.join(' ') + context)
  const remove = api.register(demo)
  assert.equal(api.execute('/Hi a', 42, 'admin'), 'a42')
  assert.throws(() => api.execute('/hi a', 42), /admin/)
  assert.throws(() => api.register({ ...demo, name: 'xx' }), /duplicate/)
  remove()
  assert.equal(api.find('hi'), undefined)
  assert.equal(api.find('xx'), undefined)
  const stock = createRegistry(new CommandPack('content'))
  assert.deepEqual(
    stock
      .describe()
      .map((d) => d.name)
      .sort(),
    defaults,
  )
  assert.equal(stock.describe().filter((d) => d.scope === 'local').length, 14)
  for (const d of stock.describe().filter((d) => d.level !== 'player'))
    assert.throws(() => stock.execute('/' + d.name, undefined!), /access/)
})
test('two real rooms isolate permission, extension lifetime, clocks and physics', async (t) => {
  const { join, host, base } = await setup({
    commands: {
      ownerPassword: 'blueberry',
      extensions: [
        {
          name: 'demo',
          install: (api, config) => {
            api.register(demo, ({ args }) => config + ' ' + args.join(' '))
          },
        },
      ],
      configure(api) {
        api.register({ ...demo, name: 'echo', aliases: [], level: 'player' }, ({ raw }) => 'host ' + raw)
      },
    },
  })
  t.after(() => host.close())
  const doc = (await fetch(base + '/api/commands').then((r) => r.json())) as CommandInfo[]
  assert.equal(doc.length, 85)
  assert.ok(!JSON.stringify(doc).includes('blueberry'))
  const a = await join(create),
    first = await a.next('welcome')
  const b = await join({ ...pilot, name: 'Blue Goose', action: 'join', code: first.code })
  const bob = await b.next('welcome')
  const second = await join({ ...pilot, action: 'public' })
  const publicRoom = await second.next('welcome')
  assert.equal(first.console?.level, 'owner')
  assert.equal(bob.console?.level, 'player')
  const hints = (cmd: string) => first.console?.completions?.[cmd]?.values
  assert.deepEqual(hints('loadplugin'), ['demo'])
  assert.ok(hints('help')?.includes('flag'))
  assert.ok(hints('set')?.includes('_tankSpeed'))
  assert.deepEqual(hints('poll'), hints('set'))
  assert.ok(!hints('password'))
  assert.equal(bob.console?.completions?.loadplugin, undefined)
  assert.equal(bob.console?.completions?.set?.switches, undefined)
  assert.ok(first.console?.completions?.set?.switches?.includes('_jumping'))
  assert.equal(publicRoom.console?.level, 'player')
  await request(b, '/echo test', /host test/)
  await request(b, '/set _gravity -12', /owner access/)
  await request(a, '/set _gravity -12', /_gravity = -12/)
  assert.equal((await b.next('settings')).gravity, 12)
  const room = host.rooms.rooms.get(first.code)!
  const other = host.rooms.rooms.get(publicRoom.code)!
  assert.equal(room.match.map.gravity, 12)
  assert.equal(other.match.map.gravity, first.settings?.gravity)
  await request(a, '/set _tankSpeed 28', /28/)
  assert.notEqual(other.match.catalog.physics.speed, 28)
  assert.equal(room.match.catalog.physics.speed, 28)
  await request(a, '/set _tankSpeed -1', /out of range/)
  await request(a, '/set _maxShots 5', /_maxShots = 5/)
  assert.equal(room.match.frame.pilots[0].slots.length, 5)
  await request(a, '/reset *', /defaults restored/)
  assert.equal(room.match.map.gravity, first.settings?.gravity)
  assert.equal(room.match.catalog.physics.speed, catalog.physics.speed)
  await request(a, '/countdown 10', /Countdown/)
  await request(a, '/countdown pause', /paused/)
  const remaining = room.match.frame.remaining
  await request(a, '/modcount +4', /Countdown/)
  assert.equal(room.match.frame.remaining, remaining + 4)
  await request(a, '/countdown resume', /Countdown/)
  assert.equal(room.match.paused, false)
  await request(a, '/loadplugin demo Owls', /demo loaded/)
  await b.next('commands', (m) => m.commands.some((d) => d.name === 'hello'))
  await request(b, '/hi Finch', /admin access/)
  await request(a, '/setgroup "Blue Goose" moderator', /moderator/)
  await b.next('commands', (m) => m.level === 'admin')
  await request(b, '/hi Finch', /Owls Finch/)
  await request(second, '/hi Finch', /Unknown/)
  await request(a, '/unloadplugin demo', /unloaded/)
  await request(b, '/hi Finch', /Unknown/)
  await request(a, '/removegroup "Blue Goose" moderator', /everyone/)
  await request(b, '/kick Finch', /admin access/)
  b.send({ op: 'chat', text: '/password blueberry', team: false })
  await b.next('commands', (m) => m.level === 'owner')
  assert.ok(!JSON.stringify(a.messages).includes('blueberry'))
  await request(b, '/gameover', /ended/)
  assert.equal(room.match.frame.stage, 'over')
  assert.notEqual(other.match.frame.stage, 'over')
})
test('direct chat, moderation, room policy and reconnect use connection identities', async (t) => {
  const { join, host, base } = await setup({ commands: { refresh: () => ({ words: ['greenpeas'] }) } })
  t.after(() => host.close())
  const cookie = (await fetch(base + '/api/catalog')).headers.get('set-cookie')!.split(';')[0]
  assert.match(cookie, /^beezers-room=[a-f0-9]{48}$/)
  const a = await join(create),
    { code } = await a.next('welcome')
  const guest = { ...pilot, action: 'join', name: 'Blue Goose', code } as const
  const b = await join(guest, cookie)
  await b.next('welcome')
  const other = await join({ ...guest, name: 'Magpie' })
  await other.next('welcome')
  a.send({ op: 'command', line: '/msg "Blue Goose" secret text' })
  assert.equal((await b.next('chat')).text, 'secret text')
  await request(b, '/me greenpeas', /filters/)
  await request(b, '/report report-7', /received/)
  await request(a, '/viewreports report-7', /report-7/)
  await request(a, '/mute "Blue Goose"', /muted/)
  await request(b, '/me tests', /Chat is muted/)
  await request(a, '/unmute #1', /unmuted/)
  b.send({ op: 'command', line: '/me rolls over' })
  assert.ok((await other.next('chat', (p) => p.text === 'rolls over')).action)
  assert.ok(!JSON.stringify(other.messages).includes('secret text'))
  assert.ok(!JSON.stringify(other.messages).includes('report-7'))
  await request(a, '/idban "Blue Goose" 1h idle', /Added id ban/)
  assert.match((await b.next('depart')).reason, /idle/)
  const retry = await join(guest, cookie)
  assert.match((await retry.next('error')).message, /Banned/)
  const earlier = await join(guest, cookie.replace('beezers-room=', 'sky-session='))
  assert.match((await earlier.next('error')).message, /Banned/)
  await request(a, '/ban 192.0.2.0/24 2d example', /Added ip/)
  await request(a, '/checkip 192.0.2.4', /matches/)
  await request(a, '/unban 192.0.2.0/24', /Removed/)
  await request(a, '/checkip 192.0.2.4', /allowed/)
  await request(a, '/hostban *.example.test 1d reason', /Added host/)
  await request(a, '/hostunban *.example.test', /Removed/)
  await request(a, '/reload groups', /reloaded/)
  await request(a, '/lagwarn 180', /180 ms/)
  await request(a, '/packetlosswarn 6', /6%/)
  await request(a, '/idletime 120', /120 seconds/)
  other.send({ op: 'command', line: '/quit' })
  assert.match((await other.next('depart')).reason, /Left/)
})
test('flag administration, voting, veto and independent replay streams', async (t) => {
  const { join, host } = await setup()
  t.after(() => host.close())
  const a = await join(create),
    { code, id } = await a.next('welcome')
  const b = await join({ ...pilot, name: 'Crow', action: 'join', code })
  await b.next('welcome')
  const room = host.rooms.rooms.get(code)!
  await a.spawn(id)
  await request(a, '/flag give #0 GM', /Gave GM/)
  assert.equal(catalog.flags[room.match.player(id)!.flag].code, 'GM')
  await a.next('frame', (m) => m.frame.pilots[0].flag !== '')
  await request(a, '/flaghistory Finch', /GM/)
  await request(a, '/flag drop Finch', /dropped/)
  await request(a, '/flag reset all noteam', /reset/)
  assert.equal(room.match.frame.pickups.length, room.match.map.pickups.length)
  await request(a, '/flag up', /lifted/)
  await request(a, '/flag reset unused', /reset/)
  await request(b, '/handicap', /Handicap mode is off/)
  await request(b, '/poll', /No active poll/)
  await request(b, '/poll set _gravity -8', /proposes/)
  await request(b, '/poll status', /1 yes · 0 no · 2 eligible/)
  await request(b, '/vote yes', /already/)
  await request(a, '/vote yes', /counted/)
  await request(b, '/poll veto', /Requires admin/)
  await request(a, '/veto', /vetoed/)
  assert.notEqual(room.match.map.gravity, 8)
  await request(a, '/record rate 0.1', /checkpoints/)
  await request(a, '/record start', /started/)
  const start = room.match.frame.tick
  await a.next('frame', (m) => m.frame.tick > start + HZ * 0.25)
  await request(a, '/record save first', /Saved first/)
  await a.next('commands', ({ completions }) => !!completions?.replay?.values.includes('first'))
  await request(a, '/record stop', /stopped/)
  await request(a, '/replay list -n', /#1 first/)
  await request(a, '/replay load #1', /Loaded first/)
  assert.equal((await a.next('review')).status, 'load')
  await request(a, '/replay play', /first · play/)
  await a.next('review', (m) => m.status === 'pause')
  assert.ok((await b.next('frame', (m) => m.frame.tick > start + HZ * 0.45)).frame.tick > start)
  await request(a, '/replay skip -1', /first/)
  await request(a, '/replay loop', /loop/)
  await request(a, '/replay pause', /pause/)
  await request(a, '/replay stop', /Resumed/)
  await a.next('review', (m) => m.status === 'stop')
  await a.next('frame', (m) => m.frame.tick > start + HZ * 0.5)
})
test('heartbeat measurements and IPv4, IPv6 and wildcard filters', () => {
  const metrics = new Measurements()
  metrics.pong(metrics.ping(1), 51)
  metrics.pong(metrics.ping(101), 181)
  metrics.ping(201)
  metrics.pong(metrics.ping(301), 371)
  assert.equal(metrics.loss, 25)
  assert.ok(metrics.jitter > 0 && metrics.lag > 50)
  const book = new BanBook(['192.0.2.*'])
  assert.match(book.reason({ address: '192.0.2.46' } as Client), /policy/)
  book.add('ip', '2001:db8::/32', Infinity, 'ex')
  assert.match(book.check('2001:db8::4'), /ex/)
  assert.throws(() => book.add('ip', '10.1234.*.*', Infinity, 'ex'), CommandError)
})
test('a host-provided capability can be renamed in a pack and a sensitive command keeps its privacy', async (t) => {
  const definitions: CommandInfo[] = [
    { ...demo, name: 'greet', aliases: ['hola'], level: 'player', option: 'Windward' },
    { ...demo, name: 'signin', aliases: ['key'], level: 'player', handler: 'auth' },
  ]
  const { join, host, base } = await setup({
    commands: {
      ownerPassword: 'helloguest',
      definitions,
      identify: () => ({ account: 'constructor' }),
      configure(api) {
        api.provide('test', ({ args, definition }) => definition.option + ' greets ' + args.join(' '))
      },
    },
  })
  t.after(() => host.close())
  const doc = (await (await fetch(base + '/api/commands')).json()) as CommandInfo[]
  assert.equal(doc.length, 2)
  assert.equal(doc.find((d) => d.name === 'signin')?.sensitive, true)
  const a = await join({ ...pilot, action: 'public' })
  const first = await a.next('welcome')
  assert.equal(first.console?.level, 'player')
  await request(a, '/hola "Blue Finch"', /Windward greets Blue Finch/)
  await request(a, '/reset *', /Unknown/)
  await request(a, '/key helloguest', /Authenticated/)
  await a.next('commands', (m) => m.level === 'owner')
  assert.ok(!JSON.stringify(a.messages).includes('helloguest'))
})
test('misconfigured command levels and overlapping group names fail validation', () => {
  const api = new CommandAPI<number>()
  assert.throws(() => api.register({ ...demo, level: 'unknown' as never }, () => {}), /level/)
  assert.throws(
    () => new CommandPack('content', { refresh: () => ({ groups: { Leads: 'owner', leads: 'admin' } }) }),
    /unique/,
  )
})
test('a room owner can disable, restore and end a round clock without accidental timeouts', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const peer = await join({ ...create, rules: { ...create.rules, minutes: 5 } })
  const first = await peer.next('welcome')
  const { match } = host.rooms.rooms.get(first.code)!
  const round = first.frame.round
  assert.equal(first.frame.stage, 'play')
  await request(peer, '/set _timeLimit 0', /_timeLimit = 0/)
  await request(peer, '/modcount +12', /no time limit/)
  await request(peer, '/countdown pause', /no time limit/)
  assert.equal(match.frame.remaining, 0)
  assert.equal(match.frame.round, round)
  assert.equal(match.frame.stage, 'play')
  await request(peer, '/reset _timeLimit', /_timeLimit = /)
  assert.ok(match.frame.remaining > 0)
  assert.equal(match.rules.minutes, 5)
  await request(peer, '/countdown 10', /Countdown/)
  await request(peer, '/set _timeLimit 0', /_timeLimit = 0/)
  assert.ok(match.frame.remaining > 0 && match.frame.remaining <= 10)
  await request(peer, '/countdown cancel', /no time limit/)
  assert.equal(match.paused, false)
  await request(peer, '/gameover', /ended this round/)
  assert.equal(match.frame.stage, 'over')
})

test('flag IDs distinguish held, dropped, cooling and lifted powers in an actual room', async (t) => {
  const { join, host } = await setup()
  t.after(() => host.close())
  const peer = await join(create)
  const { code, id } = await peer.next('welcome')
  await peer.spawn(id)
  const room = host.rooms.rooms.get(code)!
  const { frame, flags, goals, map, catalog } = room.match
  const p = room.match.player(id)!
  const count = frame.pickups.length,
    teams = frame.teamFlags.length
  const laser = frame.pickups.find((x) => x.flag === 'laser')!
  const start = { ...laser }
  await request(peer, '/flag give Finch L', /Gave L/)
  assert.ok(laser.cooldown > 0)
  assert.notDeepEqual([laser.x, laser.z], [start.x, start.z])
  const held = flags.heldId(p)!
  assert.notEqual(held, laser.id)
  await request(peer, '/flag show', new RegExp('#' + held + ' L · carried by Finch'))
  await request(peer, '/flag reset #' + laser.id, /Flags reset/)
  assert.equal(laser.cooldown, 0)
  assert.equal(p.flag, 'laser')
  await request(peer, '/flag reset #' + held, /Flags reset/)
  assert.equal(p.flag, '')
  await request(peer, '/flag give Finch FP', /Gave FP/)
  const reserve = flags.heldId(p)!
  assert.ok(!frame.pickups.some((x) => x.id === reserve))
  await request(peer, '/flag give Finch FP', /unavailable/)
  await request(peer, '/flag take #0', /took FP from Finch/)
  assert.equal(p.flag, '')
  assert.ok(frame.pickups.some((x) => x.id === reserve && x.expires !== undefined))
  await request(peer, '/flag reset #' + reserve, /Flags reset/)
  assert.equal(frame.pickups.length, count)
  assert.ok(frame.pickups.some((x) => x.id === reserve && !x.cooldown && x.expires === undefined))
  await request(peer, '/flag up', /lifted/)
  assert.equal(frame.pickups.length, 0)
  assert.equal(frame.teamFlags.length, 0)
  assert.equal(flags.lifted.length, count)
  assert.equal(goals.lifted.length, teams)
  for (let i = 0; i < HZ * 20; i++) flags.time()
  assert.equal(frame.pickups.length, 0)
  await request(peer, '/flag show', /GM · lifted/)
  await request(peer, '/flag reset GM', /Flags reset/)
  assert.ok(frame.pickups.length && frame.pickups.every((x) => x.flag === 'guided-missile'))
  await request(peer, '/flag reset team', /Flags reset/)
  assert.equal(frame.teamFlags.length, teams)
  const red = teamFlagCode(catalog, frame.teamFlags[0].team)
  await request(peer, '/flag give Finch ' + red, /Gave /)
  assert.ok(p.teamFlag)
  await request(peer, '/flag reset all noteam', /Flags reset/)
  assert.ok(p.teamFlag)
  assert.equal(frame.pickups.length, map.pickups.length)
  await request(peer, '/flag reset ' + red, /Flags reset/)
  assert.equal(p.teamFlag, '')
  await request(peer, '/flag give #0 GM', /Gave GM/)
  await request(peer, '/flag reset unused noteam', /Flags reset/)
  assert.equal(p.flag, 'guided-missile')
  await request(peer, '/flag reset team noteam', /Use .*reset/)
  assert.equal(p.flag, 'guided-missile')
  await request(peer, '/flag reset', /Flags reset · all/)
  assert.equal(p.flag, '')
  assert.equal(frame.pickups.length, count)
  assert.equal(new Set(frame.pickups.map((x) => x.id)).size, count)
  assert.equal(flags.lifted.length + goals.lifted.length, 0)
})
test('players can vote to relocate unused flags without stripping the carrier', async (t) => {
  const { join, host } = await setup()
  t.after(() => host.close())
  const owner = await join(create)
  const { code, id } = await owner.next('welcome')
  const driver = await join({ ...pilot, name: 'Blue Jay', action: 'join', code })
  await driver.next('welcome')
  await owner.spawn(id)
  const { match, control } = host.rooms.rooms.get(code)!
  await request(owner, '/flag give Finch GM', /Gave GM/)
  await request(driver, '/help flag', /poll flagreset/)
  await request(driver, '/flag reset', /Requires admin/)
  const positions = match.frame.pickups.map((x) => [x.x, x.z])
  await request(driver, '/poll flagreset', /reset unused flags/)
  await request(owner, '/vote yes', /Vote counted/)
  await owner.next('notice', (m) => m.lines.some((line) => line.includes('Vote passed')))
  match.frame.tick += 3 * HZ
  control.poll.tick()
  await driver.next('notice', (m) => m.lines.some((line) => line.includes('Vote enacted')))
  assert.equal(match.player(id)!.flag, 'guided-missile')
  assert.ok(match.frame.pickups.every((x, i) => x.x !== positions[i][0] || x.z !== positions[i][1]))
})
test('duration aliases and compound years work for room bans', async (t) => {
  const { join, host } = await setup()
  t.after(() => host.close())
  const owner = await join(create)
  await owner.next('welcome')
  for (const [duration, result] of [
    ['short', '300 min'],
    ['default', '300 min'],
    ['max', 'permanent'],
    ['1y1d', '527040 min'],
  ]) {
    await request(owner, '/hostban sample.invalid ' + duration + ' test', /Added host ban/)
    await request(owner, '/hostbanlist', new RegExp(result))
    await request(owner, '/hostunban sample.invalid', /Removed ban/)
  }
})
