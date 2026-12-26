import { prepareTransport, arenaData, publicHost } from './transport.js'
import { gameTitle } from '../shared/version.mjs'
import { setLanguage, tr } from './i18n.js'
import { render } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { Catalog } from '../shared/content.js'
import { Engine } from './engine.js'
import { installPointers } from './pointers.js'
import { storedProfile, storedLanguage, validatePrefs, save, type Update } from './profile.js'
import type { MenuProps, Screen } from './ui/home.js'
import { Lobby } from './ui/lobby.js'
import { menuDismissed, mountMenuSounds } from './ui/menu-sounds.js'
import { afterPaint, arenaLoading, type LoadingState } from './ui/loading.js'
import { Session, JoinDenied, connect } from './session.js'
import { Hud } from './ui/hud.js'
import { browserDevice, issueContext, ReportAction, watchIssues } from './ui/issues.js'
import type { JoinRequest, WaitingRoom } from '../shared/types.js'
import './ui/style.css'
import './ui/panels.css'
import './ui/hud.css'
import './ui/lobby.css'
import './ui/menu.css'

function App({ engine }: { engine: Engine }) {
  const catalog = engine.catalog
  const [prefs, change] = useState(engine.prefs)
  const [, redraw] = useState(0)
  useLayoutEffect(() => {
    const sync = async () => {
      if (await setLanguage(prefs.language)) redraw((v) => v + 1)
    }
    void sync()
    window.addEventListener('languagechange', sync)
    return () => window.removeEventListener('languagechange', sync)
  }, [prefs.language])
  const entry = new URLSearchParams(location.search)
  const [screen, show] = useState<Screen>(
    entry.get('room') || entry.has('multiplayer')
      ? 'rooms'
      : entry.has('mods')
        ? 'mods'
        : entry.has('garage')
          ? 'garage'
          : 'home',
  )
  const [playing, setPlaying] = useState<Session>()
  const [error, setError] = useState('')
  const [waiting, queue] = useState<WaitingRoom>()
  const [pending, setPending] = useState(false)
  const [loading, setLoading] = useState<LoadingState | undefined>(() =>
    publicHost() &&
    /^[A-Z2-9]{6}$/.test(entry.get('room') ?? '') &&
    /^(join|watch)$/.test(entry.get('play') ?? '')
      ? { map: '', cancel: cancelLookup }
      : undefined,
  )
  function cancelLookup() {
    setLoading(undefined)
    show('home')
  }
  const abort = useRef<AbortController | null>(null)
  const leave = (home = false) => {
    engine.switch()
    issueContext('lobby')
    setPlaying(undefined)
    if (home || !playing?.welcome.entry) show('home')
  }
  useLayoutEffect(() => {
    const fastQuit = (e: KeyboardEvent) => {
      if (e.code !== 'F12' || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.repeat) return
      abort.current?.abort()
      if (!abort.current) setLoading(undefined)
      setError('')
      if (playing) leave(true)
      else show('home')
    }
    window.addEventListener('keydown', fastQuit, true)
    return () => window.removeEventListener('keydown', fastQuit, true)
  }, [playing])
  useLayoutEffect(() => {
    if (playing) return
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !e.repeat && !e.isComposing) {
        if (pending) abort.current?.abort()
        else if (loading) cancelLookup()
        else if (error) setError('')
        else if (screen !== 'home') show('home')
        else return
        menuDismissed()
      }
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [playing, pending, error, screen, loading])
  const update: Update = (patch) => {
    const p = { ...engine.prefs, ...patch }
    change(p)
    engine.apply(p)
    save(p)
  }
  engine.staticMenu = pending || (screen !== 'home' && screen !== 'garage')
  engine.garage.setFocus(screen === 'garage')
  const [loaded, select] = useState(catalog)
  const launch = async (request: JoinRequest, gameCatalog = catalog, worldName?: string) => {
    select(gameCatalog)
    if (pending || engine.active) return
    const ctrl = new AbortController()
    issueContext('join')
    abort.current = ctrl
    setPending(true)
    setLoading(arenaLoading(request, gameCatalog, () => ctrl.abort(), worldName))
    setError('')
    let socket: WebSocket | undefined
    try {
      const [ws, welcome] = await connect(request, ctrl.signal, queue)
      socket = ws
      // A local server can answer before the joining dialog is visible.
      // Keep any notices and frames sent immediately after welcome.
      const early: MessageEvent[] = []
      ws.onmessage = (e) => early.push(e)
      setLoading({ map: gameCatalog.maps[welcome.rules.map].name })
      await afterPaint()
      if (ctrl.signal.aborted) {
        ws.close()
        return
      }
      if (ws.readyState !== WebSocket.OPEN) throw new JoinDenied(tr('Connection closed. Please try again.'))
      const game = new Session(
        engine,
        socket,
        welcome,
        request.action === 'practice' ? (request.flag ?? '') : '',
        update,
        gameCatalog,
      )
      for (const event of early) ws.onmessage?.call(ws, event)
      engine.switch(game)
      issueContext('match')
      setPlaying(game)
      if (!welcome.entry) show('home')
      if (location.search.includes('room=')) history.replaceState(null, '', location.pathname)
    } catch (e) {
      socket?.close()
      if (!ctrl.signal.aborted) {
        if (!(e instanceof JoinDenied)) console.error(e)
        setError(e instanceof Error ? e.message : tr('Could not connect.'))
      }
    } finally {
      if (!engine.active) issueContext('lobby')
      queue(undefined)
      setLoading(undefined)
      setPending(false)
      abort.current = null
    }
  }
  const props: MenuProps = { prefs, catalog: waiting ? loaded : catalog, update, show, launch }
  if (playing) return <Hud session={playing} leave={() => leave()} />
  return (
    <Lobby
      {...props}
      loading={loading}
      revealRoom={() => {
        if (!abort.current) setLoading(undefined)
      }}
      displayTank={(model) => engine.garage.select(model, 'rogue', prefs.previewFlag)}
      screen={screen}
      sound={engine.sound}
      gpu={engine.gpu}
      pending={pending}
      waiting={waiting}
      error={error}
      reload={() => location.reload()}
      cancel={() => {
        abort.current?.abort()
        setError('')
      }}
    />
  )
}

async function main() {
  let engine: Engine | undefined
  watchIssues(() => {
    if (engine?.active instanceof Session) engine.active.show('menu')
  })
  installPointers()
  document.title = gameTitle
  const ui = document.querySelector<HTMLDivElement>('#ui')!
  const canvas = document.querySelector('canvas')!
  const profile = storedProfile()
  const localizing = setLanguage(storedLanguage(profile))
  try {
    issueContext('server')
    await prepareTransport()
    const catalog: Catalog = await arenaData('/api/catalog', { signal: AbortSignal.timeout(12000) }).then(
      (r) => r.json(),
    )
    // Mount custom flag assets only from verified packs.
    delete catalog.art
    delete catalog.sounds
    const prefs = validatePrefs(catalog, profile)
    await Promise.all([document.fonts.load('700 226px "Barlow Condensed"'), localizing])
    issueContext('graphics')
    engine = new Engine(canvas, catalog, prefs)
    issueContext('lobby', browserDevice(engine.gpu.name))
    const sound = engine.sound
    mountMenuSounds(ui, (cue) => sound.menu(cue))
    render(<App engine={engine} />, ui)
  } catch (error) {
    console.error(error)
    await localizing
    render(
      <section class="scrim">
        <div class="popup">
          <div class="pop-body stack">
            <h2>{tr('Unable to start')}</h2>
            <p>
              {tr(
                'Beezers needs a connection to the game server and WebGL 2 graphics. Check the server and browser graphics settings, then retry.',
              )}
            </p>
            <ReportAction kind="startup" reason={error} />
            <button class="primary" onClick={() => location.reload()}>
              {tr('Retry')}
            </button>
          </div>
        </div>
      </section>,
      ui,
    )
  } finally {
    document.getElementById('opening')?.remove()
  }
}
void main()
