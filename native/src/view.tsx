import { activeCatalog } from '../../src/shared/world.js'
import { render } from 'preact'
import { wheel } from './wheel.js'
import { UpgradeDialog } from './upgrade-dialog.js'
import type { UpgradeState } from './ipc.js'
import { Lobby } from '../../src/client/ui/lobby.js'
import { menuDismissed, mountMenuSounds } from '../../src/client/ui/menu-sounds.js'
import { afterPaint, Loading } from '../../src/client/ui/loading.js'
import { Hud } from '../../src/client/ui/hud.js'
import type { Screen, ServerView } from '../../src/client/ui/home.js'
import type { MatchView } from '../../src/client/ui/contract.js'
import type { Group } from '../../src/client/match-console.js'
import type { Live, ToView, Bounds } from './ipc.js'
import { commandName, type CommandInfo } from '../../src/shared/commands.js'
import type { JoinRequest, WaitingRoom } from '../../src/shared/types.js'
import type { Update } from '../../src/client/profile.js'
import { tell, NativeMixer } from './bridge.js'
import '../../src/client/ui/style.css'
import '../../src/client/ui/panels.css'
import '../../src/client/ui/hud.css'
import '../../src/client/ui/lobby.css'
import './view.css'
import { mountSelectMenus } from './choices.js'

const root = document.getElementById('ui')!
mountSelectMenus()
let app: Extract<ToView, { type: 'hello' }>
let sound: NativeMixer
let leaving = false
mountMenuSounds(root, (cue) => {
  if (leaving || (showUpgrade() && upgrade?.stage === 'install')) return
  sound.preview(cue)
})
let disconnected = false,
  pending = false,
  error = '',
  screen: Screen = 'home'
let session: MatchView | undefined
let waiting: WaitingRoom | undefined
let loading = ''
let inviteCode = ''
let serverView: ServerView | undefined
let upgrade: UpgradeState | null = null
const showUpgrade = () => !!upgrade && screen === 'home' && !pending && !error && !session
function dismissUpgrade() {
  if (upgrade?.stage !== 'install') tell({ type: 'upgrade', action: 'dismiss' })
}
function switchServer(url: string, code: string, view?: ServerView) {
  if (pending) return
  serverView = view
  pending = true
  error = ''
  tell({ type: 'server', url, code })
  refresh()
}
let commands: CommandInfo[] = []
const update: Update = (patch) => {
  app.prefs = { ...app.prefs, ...patch }
  sound.prefs = app.prefs
  tell({ type: 'options', patch })
  refresh()
}
function show(next: Screen) {
  if (next === 'home') {
    inviteCode = ''
    serverView = undefined
  }
  screen = next
  tell({ type: 'screen', screen })
  refresh()
}
function cancel() {
  if (pending) tell({ type: 'cancel' })
  disconnected = false
  pending = false
  waiting = undefined
  serverView = undefined
  error = ''
  refresh()
}
let loaded: typeof app.catalog | undefined
function launch(request: JoinRequest, gameCatalog = app.catalog) {
  loaded = gameCatalog
  if (pending) return
  error = ''
  pending = true
  tell({ type: 'join', request })
  refresh()
}
function leave() {
  leaving = true
  tell({ type: 'leave' })
}

function live(data: Live) {
  app.gpu.pressure = data.pressure
  const me = data.frame.pilots.find((v) => v.id === data.selected) ?? data.frame.pilots[0]
  return {
    frame: data.frame,
    viewer: me,
    observers: data.observers,
    followingLeader: data.followingLeader,
    ping: data.ping,
    delayed: data.delayed,
    lastKnockout: data.lastKnockout,
    notice: data.notice ? { ...data.notice, time: performance.now() + data.notice.time } : undefined,
    flagAlertUntil: data.flagAlertMs ? performance.now() + data.flagAlertMs : 0,
    timings: data.timings
      ? { history: { columns: data.timings.columns, summary: () => data.timings!.stats } }
      : undefined,
    engine: {
      counter: { fps: data.fps, p95: data.p95, peak: data.peak },
      pacing: { hz: data.hz, divisor: data.divisor, budget: data.budget },
      canvas: { dataset: { rayBudget: data.rays, fire: data.fire, plumes: String(data.plumes) } },
      prefs: app.prefs,
      gpu: app.gpu,
      sound,
    },
  }
}
function begin(msg: Extract<ToView, { type: 'begin' }>): MatchView {
  const { welcome, rules, practice } = msg
  const catalog = activeCatalog(loaded ?? app.catalog, rules, welcome.settings)
  const controls = { drive: 0, turn: 0, fire: false, jump: false }
  const touch = new Proxy(controls, {
    set(target, key: keyof typeof controls, value) {
      Reflect.set(target, key, value)
      tell({ type: 'touch', ...target })
      return true
    },
  })
  let tab = msg.live.group
  const view: MatchView = {
    ...live(msg.live),
    arena: { catalog, map: catalog.maps[rules.map], rules },
    get group() {
      return tab
    },
    set group(group: Group) {
      if (tab !== group) {
        tab = group
        tell({ type: 'tab', group })
      }
    },
    controls: {
      tap: (key) => tell({ type: 'tap', key }),
      touch,
      holdFire: (fire) => {
        touch.fire = fire
      },
    },
    commands: {
      debug: msg.live.debug,
      rank: 'player',
      history: [],
      visible: () => commands,
      lookup(line) {
        const name = commandName(line)
        return commands.find((item) => item.name === name || item.aliases?.includes(name))
      },
      run: (text) => tell({ type: 'command', text }),
    },
    welcome,
    practice,
    watching: welcome.watch,
    observe: (id) => tell({ type: 'observe', id }),
    left: leave,
    change: () => {},
    menuCommands: false,
    panel: 'race',
    chat: msg.live.chat ?? [],
    feed: msg.live.feed ?? [],
    chatStart: '',
    teamChat: false,
    to: '',
    error: '',
    scroll: () => {},
    send: (packet) => tell({ type: 'client', packet }),
    shortcut: (key) => tell({ type: 'shortcut', key }),
    update,
    show(panel) {
      view.panel = panel
      tell({ type: 'panel', panel })
      view.change()
      scheduleLayout()
    },
  }
  return view
}
function refresh() {
  if (!app) return
  if (loading) render(<Loading map={loading} />, root)
  else if (session) {
    session.engine.prefs = app.prefs
    session.engine.gpu = app.gpu
    render(<Hud session={session} leave={leave} keepConsole />, root)
  } else {
    render(
      <>
        <Lobby
          key={app.server + inviteCode}
          {...app}
          catalog={waiting && loaded ? loaded : app.catalog}
          inviteCode={inviteCode}
          serverView={serverView}
          switchServer={switchServer}
          displayTank={(model) => tell({ type: 'displayTank', model })}
          openCreator={() => tell({ type: 'openCreator' })}
          quit={() => tell({ type: 'quit' })}
          sound={sound}
          pending={pending}
          disconnected={disconnected}
          waiting={waiting}
          error={error}
          screen={screen}
          show={show}
          update={update}
          launch={launch}
          cancel={cancel}
          reload={() => location.reload()}
        />
        {showUpgrade() && upgrade && (
          <UpgradeDialog
            state={upgrade}
            dismiss={dismissUpgrade}
            start={() => tell({ type: 'upgrade', action: 'start' })}
          />
        )}
        {app.alternate && screen === 'home' && !error && !pending && (
          <aside class="local-session">Port 4173 is busy. Playing locally at {app.server}</aside>
        )}
      </>,
      root,
    )
  }
  scheduleLayout()
}
let lastLayout = '',
  scheduled = false
function scheduleLayout() {
  if (scheduled) return
  scheduled = true
  requestAnimationFrame(() => {
    scheduled = false
    const boxes: Bounds[] = []
    if (session?.panel === 'race') {
      const selectors = 'button, input, select, a, [role="button"], .stick-zone, .stick, .joystick'
      for (const element of root.querySelectorAll<HTMLElement>(selectors)) {
        if (element.closest('[inert]')) continue
        const b = element.getBoundingClientRect()
        if (b.width && b.height && getComputedStyle(element).pointerEvents !== 'none')
          boxes.push([b.left / innerWidth, b.top / innerHeight, b.right / innerWidth, b.bottom / innerHeight])
      }
    }
    const field = !!session && session.panel === 'race' && session.frame.stage !== 'over' && !session.watching
    const next = JSON.stringify([field, boxes])
    if (next !== lastLayout) {
      lastLayout = next
      tell({ type: 'layout', boxes, field })
    }
  })
}
function fullscreen(value: boolean) {
  app.fullscreen = value
  app.prefs.fullscreen = value
  document.dispatchEvent(new Event('fullscreenchange'))
}
function nativeFullscreen() {
  tell({ type: 'fullscreen' })
  return Promise.resolve()
}
Object.defineProperties(document, {
  fullscreenEnabled: { value: true },
  fullscreenElement: { get: () => (app?.fullscreen ? document.documentElement : null) },
  exitFullscreen: { value: nativeFullscreen },
})
document.documentElement.requestFullscreen = nativeFullscreen
window.onNativePacket = (msg) => {
  switch (msg.type) {
    case 'upgrade':
      upgrade = msg.state
      if (!session && screen === 'home' && !pending) refresh()
      break
    case 'hello':
      app = msg
      sound = new NativeMixer(msg.audio, msg.prefs)
      document.querySelector<HTMLMetaElement>('meta[name="game-server"]')!.content = msg.server
      refresh()
      void document.fonts.ready.then(() => requestAnimationFrame(() => tell({ type: 'painted' })))
      break
    case 'server':
      if (!pending) break
      app.server = msg.url
      app.catalog = msg.catalog
      app.prefs = msg.prefs
      app.alternate = false
      sound.prefs = msg.prefs
      inviteCode = msg.code
      document.querySelector<HTMLMetaElement>('meta[name="game-server"]')!.content = msg.url
      pending = false
      error = ''
      show(serverView?.screen === 'garage' ? 'garage' : 'rooms')
      break
    case 'options':
      app.prefs = msg.prefs
      sound.prefs = msg.prefs
      refresh()
      break
    case 'audio':
      sound.status = msg.status
      break
    case 'waiting':
      if (pending) {
        waiting = {
          state: msg.state,
          send: (action) => tell({ type: 'client', packet: { op: 'lobby', action } }),
        }
        refresh()
      }
      break
    case 'loading':
      loading = msg.map
      refresh()
      void afterPaint().then(() => tell({ type: 'painted' }))
      break
    case 'begin':
      loading = ''
      serverView = undefined
      inviteCode = ''
      waiting = undefined
      session = begin(msg)
      screen = 'home'
      error = ''
      pending = false
      refresh()
      break
    case 'lobby':
      app.gpu.pressure = 0
      // Leaving clears all SDL voices. Play the dismissal once the lobby
      // is back, so the reset doesn't cut it off before its first sample.
      if (leaving) sound.preview('drop')
      leaving = false
      loading = ''
      serverView = undefined
      disconnected = !!session && !!msg.error
      waiting = undefined
      session = undefined
      pending = false
      error = msg.error ?? ''
      refresh()
      break
    case 'full':
      fullscreen(msg.value)
      break
    case 'panel':
      if (session) {
        session.chatStart = msg.initial ?? ''
        session.menuCommands = !!msg.commands
        session.teamChat = !!msg.team
        session.to = msg.to ?? ''
        // This transition came from the game. Don't echo it back and
        // invalidate the HUD again or overwrite a more recent input.
        session.panel = msg.panel
        session.change()
        scheduleLayout()
      }
      break
    case 'offline':
      if (session) {
        session.error = msg.error
        session.change()
      }
      break
    case 'commands':
      if (session) {
        commands = msg.list
        session.commands.rank = msg.rank
        session.commands.history.splice(0, session.commands.history.length, ...msg.history)
        session.change()
      }
      break
    case 'wheel':
      wheel(msg)
      break
    case 'scroll':
      session?.scroll(msg.lines)
      break
    case 'live':
      if (session) {
        const { live: data } = msg
        Object.assign(session, live(data))
        session.commands.debug = data.debug
        if (data.group !== session.group) session.group = data.group
        if (data.feed) session.feed = data.feed
        if (data.chat) session.chat = data.chat
        session.change()
        scheduleLayout()
      }
      break
  }
}
document.addEventListener('keydown', (ev) => {
  if (!app || ev.defaultPrevented) return
  if (!ev.repeat && (ev.key === 'F5' || ev.key === 'F1')) {
    ev.preventDefault()
    if (ev.key === 'F5') tell({ type: 'shortcut', key: 'snapshot' })
    else tell({ type: 'fullscreen' })
    return
  }
  if (session) return
  if (ev.repeat || ev.isComposing) return
  if (showUpgrade()) {
    if (ev.key === 'Escape' && upgrade?.stage !== 'install') {
      dismissUpgrade()
      menuDismissed()
    }
    return
  }
  if (ev.key === 'Escape') {
    if (error || pending) cancel()
    else if (screen !== 'home') show('home')
    else return tell({ type: 'quit' })
    menuDismissed()
  } else if (
    ev.key === 'Enter' &&
    screen === 'home' &&
    !pending &&
    !error &&
    document.activeElement === document.body
  ) {
    root.querySelector<HTMLButtonElement>('.bar.go')?.click()
  }
})
document.addEventListener('dragstart', (e) => e.preventDefault())
window.addEventListener('resize', scheduleLayout)
window.addEventListener('error', (e) => tell({ type: 'failure', message: String(e.message) }))
window.addEventListener('unhandledrejection', (e) => tell({ type: 'failure', message: String(e.reason) }))
window.beezersPanel?.listen(window.onNativePacket)
tell({ type: 'ready', pixelRatio: window.devicePixelRatio })
