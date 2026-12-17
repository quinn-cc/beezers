import { byScore } from '../shared/pilots.js'
import { cockpitZoom } from '../shared/vision.js'
import { hasTeam } from '../shared/types.js'
import { clamp } from '../shared/geometry.js'
import type { Shortcut } from './input.js'
import type { Session } from './session.js'
import { toggleAudio, type Prefs } from './profile.js'

// Native SDL events, browser controls and the HUD all dispatch the same actions.
type Target = Pick<
  Session,
  | 'update'
  | 'panel'
  | 'show'
  | 'log'
  | 'zoom'
  | 'scroll'
  | 'group'
  | 'change'
  | 'watching'
  | 'practice'
  | 'chatStart'
  | 'menuCommands'
  | 'frame'
  | 'welcome'
  | 'to'
  | 'lastTo'
  | 'nemesis'
  | 'teamChat'
  | 'send'
  | 'selected'
  | 'observe'
  | 'fullscreen'
  | 'takeSnapshot'
> & {
  engine: { prefs: Prefs }
  field: Pick<Session['field'], 'roam' | 'headlights'>
}
export function executeShortcut(s: Target, key: Shortcut) {
  const prefs = s.engine.prefs
  switch (key) {
    case 'menu':
      s.show(s.panel === 'race' ? 'menu' : 'race')
      break
    case 'scores':
      s.show(s.panel === 'scores' ? 'race' : 'scores')
      break
    case 'roster':
      s.update({ scores: !prefs.scores })
      break
    case 'headlights': {
      if (s.watching) break
      const lit = prefs.headlights === 'auto' ? s.field.headlights.driverActive : prefs.headlights === 'on'
      s.update({ headlights: lit ? 'off' : 'on' })
      s.log('Headlights ' + (lit ? 'off' : 'on') + ' · Manual', '#f2e2b4', 'game')
      break
    }
    case 'radar':
      s.update({ showRadar: !prefs.showRadar })
      break
    case 'console':
      s.update({ showConsole: !prefs.showConsole })
      break
    case 'near':
    case 'mid':
    case 'far':
      s.update({ showRadar: true, radar: ['near', 'mid', 'far'].indexOf(key) })
      break
    case 'closer':
    case 'farther':
      s.update({ showRadar: true, radar: clamp(prefs.radar + (key === 'closer' ? -0.25 : 0.25), -2, 2) })
      break
    case 'radarFlags':
      s.update({ radarFlags: !prefs.radarFlags })
      break
    case 'worldFlags':
      s.update({ worldFlags: !prefs.worldFlags })
      break
    case 'labels':
      s.update({ labels: !prefs.labels })
      break
    case 'flagHelp':
      s.update({ help: !prefs.help })
      break
    case 'slow':
      s.update({ slow: !prefs.slow })
      s.log('Half-speed keys ' + (!prefs.slow ? 'on' : 'off'), '#f6df98', 'server')
      break
    case 'binoculars':
    case 'zoomIn':
    case 'zoomOut':
    case 'zoomReset':
      s.zoom = cockpitZoom(s.zoom, key)
      break
    case 'upPage':
    case 'downPage':
    case 'up':
    case 'down':
    case 'bottom':
      s.scroll({ upPage: -10, downPage: 10, up: -3, down: 3, bottom: Infinity }[key])
      break
    case 'allLog':
    case 'chatLog':
    case 'hostLog':
    case 'gameLog':
      s.group = ({ allLog: 'all', chatLog: 'chat', hostLog: 'server', gameLog: 'game' } as const)[key]
      if (!prefs.showConsole) s.update({ showConsole: true })
      s.change()
      break
    case 'fullscreen':
      s.fullscreen()
      break
    case 'snapshot':
      s.takeSnapshot()
      break
    case 'slash':
    case 'commands':
    case 'chat':
    case 'teamchat':
    case 'private':
    case 'nemesis': {
      const command = key === 'slash' || key === 'commands'
      if (!command && key !== 'chat' && (!prefs.chat || s.watching || s.practice)) break
      if (
        key === 'teamchat' &&
        !hasTeam(s.frame.pilots.find((p) => p.id === s.welcome.id)?.team ?? '', s.welcome.rules.mode)
      ) {
        s.log('No team chat for independent drivers.', '#f1dc9c', 'server')
        break
      }
      s.chatStart = command || !prefs.chat || s.practice ? '/' : ''
      s.menuCommands = key === 'commands'
      const others = s.frame.pilots.filter((p) => !p.bot && p.id !== s.welcome.id)
      s.to = ''
      if (key === 'private' || key === 'nemesis') {
        const chosen = key === 'private' ? s.lastTo : s.nemesis
        const other = others.find((p) => p.id === chosen) ?? (key === 'private' ? others[0] : undefined)
        if (!other) {
          s.log('No player available for that message.', '#f1dc9c', 'server')
          break
        }
        s.to = other.id
      }
      s.teamChat = key === 'teamchat'
      s.show('chat')
      break
    }
    case 'refill':
      if (s.practice) s.send({ op: 'refill' })
      break
    case 'previous':
    case 'next': {
      if (!s.watching) break
      const list = s.frame.pilots.slice().sort(byScore)
      if (!list.length) break
      const selected = s.selected
      const index = list.findIndex((p) => p.id === selected)
      s.observe(list[(index + (key === 'next' ? 1 : -1) + list.length) % list.length].id)
      break
    }
    case 'mute':
      s.update(toggleAudio(prefs))
      break
  }
}
