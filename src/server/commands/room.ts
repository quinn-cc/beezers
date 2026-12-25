import { CommandError, requireValue, allowed, wildcard, syntax } from '../../shared/commands.js'
import { modeInfo, HZ, PROTOCOL } from '../../shared/types.js'
import { member } from './users.js'
import type { ServerAPI } from './pack.js'
import type { RoomConsole } from './console.js'

function page(control: RoomConsole, topic: string) {
  const key = topic.replace(/^\//, '').toLowerCase()
  const pages = control.policy.pages
  if (!key)
    return [
      'Help pages · ' + Object.keys(pages).join(', '),
      'Use /? for commands or /help followed by a command or page.',
    ]
  if (Object.hasOwn(pages, key)) return pages[key]
  const definition = control.find(key)
  if (definition)
    return [
      syntax(definition) + ' · ' + definition.summary,
      definition.category + ' · ' + definition.scope + ' · ' + definition.level,
    ]
  throw new CommandError('No help found for ' + key + '.')
}
export function roomCommands(api: ServerAPI) {
  api.provide('list', ({ args, context: { control } }) => {
    const key = (args[0] ?? '').toLowerCase().replace(/^\//, '')
    if (key && control.find(key)) return page(control, key)
    const rows = new Map<string, string[]>()
    for (const d of control.describe()) {
      if (!wildcard(d.name, key.includes('*') ? key : '*' + key + '*')) continue
      const group = d.category + (d.level === 'player' ? '' : ' (' + d.level + ')')
      if (!rows.has(group)) rows.set(group, [])
      rows.get(group)!.push('/' + d.name)
    }
    return rows.size
      ? [...rows].map(([group, names]) => group + ' · ' + names.join(' '))
      : 'No matching commands.'
  })
  api.provide('manual', ({ context: { control }, args }) => page(control, args.join(' ')))
  api.provide('sendPage', ({ context: { control, room }, args, definition }) => {
    requireValue(args.length >= 2, syntax(definition))
    const c = member(room, args.slice(0, -1).join(' ')).client
    requireValue(c, 'Bots cannot receive help.')
    c.notice(page(control, args.at(-1)!))
    return 'Help sent to ' + c.name + '.'
  })
  api.provide('info', ({ context: { control, room }, definition }) => {
    const { rules, map } = room.match
    const sec = Math.floor((performance.now() - control.pack.start) / 1000)
    const items = {
      date: new Date().toISOString().slice(0, 19).replace('T', ' ') + ' UTC',
      owner: 'Host · ' + control.pack.ownerName,
      server:
        'Beezers · protocol ' +
        PROTOCOL +
        ' · ' +
        HZ +
        ' Hz · ' +
        room.code +
        ' · ' +
        map.name +
        ' · ' +
        modeInfo[rules.mode].name,
      uptime:
        'Host uptime · ' +
        Math.floor(sec / 3600) +
        'h ' +
        (Math.floor(sec / 60) % 60) +
        'm ' +
        (sec % 60) +
        's',
    }
    return items[definition.option as keyof typeof items]
  })
  api.provide('speak', ({ definition, context: { room, control, peer, team, to }, raw, args }) => {
    requireValue(raw, syntax(definition))
    if (definition.option === 'action') return control.speak(peer, raw, team, to, true)
    if (definition.option === 'server') {
      control.canSpeak(peer, raw)
      control.broadcast(['Server · ' + raw])
      return
    }
    const [token, ...body] = args
    const text = body.join(' ')
    requireValue(token && text, syntax(definition))
    const group = token.toLowerCase()
    if (group === '>all' || group === '>team') return control.speak(peer, text, group === '>team')
    if (group === '>admin' || group === '>admins') {
      control.canSpeak(peer, text)
      for (const c of room.clients)
        if (c === peer || allowed(control.rank(c), 'admin'))
          c.send({
            op: 'notice',
            kind: 'chat',
            sender: peer.name,
            registered: peer.player ? true : undefined,
            lines: ['To admins · ' + peer.name + ' · ' + text],
          })
      return
    }
    const dest = member(room, token).client
    requireValue(dest, 'Bots cannot receive messages.')
    requireValue(
      !peer.watch || dest.watch || allowed(control.rank(peer), 'admin'),
      'Observers can chat with other observers and administrators.',
    )
    return control.speak(peer, text, false, dest.id)
  })
  api.provide('leave', ({ raw, context: { control, peer } }) => {
    if (raw) control.message(peer, raw, false)
    peer.depart('Left the room.')
  })
  api.provide('disconnect', ({ context: { control, room }, definition }) => {
    control.closed = definition.option === 'close'
    for (const c of room.clients)
      c.depart(control.closed ? 'The owner closed the room.' : 'The owner cleared the room.')
  })
  api.provide('serverDebug', ({ context: { control }, args, definition }) => {
    if (args.length) {
      const n = Number(args[0])
      requireValue(args.length === 1 && Number.isInteger(n) && n >= 0 && n <= 4, syntax(definition))
      control.debug = n
    }
    return 'Room diagnostics · level ' + control.debug
  })
  api.provide('refresh', ({ context: { control, room }, args, definition }) => {
    const key = (args[0] ?? 'all').toLowerCase()
    const sections = {
      groups: 'groups',
      users: 'users',
      badwords: 'words',
      helpfiles: 'pages',
      bans: 'master',
    } as const
    requireValue(key === 'all' || Object.hasOwn(sections, key), syntax(definition))
    const fresh = control.pack.policy()
    for (const [name, section] of Object.entries(sections)) {
      if (name !== key && key !== 'all') continue
      Object.assign(control.policy, { [section]: fresh[section] })
      if (section === 'master') control.bans.reload(fresh.master)
    }
    for (const c of room.clients) control.refreshMenu(c)
    return 'Room policy reloaded · ' + key
  })
  api.provide('plugins', ({ context: { control }, args, definition }) => {
    const list = control.installed()
    const names = [...control.pack.extensions.keys()]
    if (definition.option === 'list')
      return names.length
        ? names.map((n) => n + (list.includes(n) ? ' · loaded' : ' · available'))
        : 'No extensions installed on this host.'
    const name = args[0]?.toLowerCase()
    requireValue(name, syntax(definition))
    requireValue(names.includes(name), 'Choose a trusted extension installed on the host.')
    const add = definition.option === 'load'
    requireValue(add !== list.includes(name), add ? 'Already loaded.' : 'That extension is not active.')
    control.toggle(name, add ? args.slice(1).join(' ') : undefined)
    return name + (add ? ' loaded.' : ' unloaded.')
  })
}
