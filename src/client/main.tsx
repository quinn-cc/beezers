import { prepareTransport, arenaData } from './transport.js'
import { render } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Catalog } from '../shared/content.js'
import { Engine } from './engine.js'
import { readPrefs, save, type Update } from './profile.js'
import type { MenuProps, Screen } from './ui/home.js'
import { Lobby } from './ui/lobby.js'
import { Session, JoinDenied, connect } from './session.js'
import { Hud } from './ui/hud.js'
import type { JoinRequest, WaitingRoom } from '../shared/types.js'
import './ui/style.css'
import './ui/panels.css'
import './ui/hud.css'
import './ui/lobby.css'

function App({ engine }: { engine: Engine }) {
  const catalog = engine.catalog
  const [prefs, change] = useState(engine.prefs)
  const entry = new URLSearchParams(location.search)
  const [screen, show] = useState<Screen>(entry.get('room') || entry.has('multiplayer') ? 'rooms' : 'home')
  const [playing, setPlaying] = useState<Session>()
  const [error, setError] = useState('')
  const [waiting, queue] = useState<WaitingRoom>()
  const [pending, setPending] = useState(false)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => {
    if (playing) return
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pending) abort.current?.abort()
        else if (error) setError('')
        else show('home')
      }
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [playing, pending, error])
  const update: Update = (patch) => {
    const p = { ...engine.prefs, ...patch }
    change(p)
    engine.apply(p)
    save(p)
  }
  engine.staticMenu = pending || (screen !== 'home' && screen !== 'garage')
  engine.garage.setFocus(screen === 'garage')
  const [loaded, select] = useState(catalog)
  const launch = async (request: JoinRequest, gameCatalog = catalog) => {
    select(gameCatalog)
    if (pending || engine.active) return
    const ctrl = new AbortController()
    abort.current = ctrl
    setPending(true)
    setError('')
    let socket: WebSocket | undefined
    try {
      const [ws, welcome] = await connect(request, ctrl.signal, queue)
      socket = ws
      const game = new Session(
        engine,
        socket,
        welcome,
        request.action === 'practice' ? (request.flag ?? '') : '',
        update,
        gameCatalog,
      )
      engine.switch(game)
      setPlaying(game)
      show('home')
      if (location.search.includes('room=')) history.replaceState(null, '', location.pathname)
    } catch (e) {
      socket?.close()
      if (!ctrl.signal.aborted) {
        if (!(e instanceof JoinDenied)) console.error(e)
        setError(e instanceof Error ? e.message : 'Could not connect.')
      }
    } finally {
      queue(undefined)
      setPending(false)
      abort.current = null
    }
  }
  const props: MenuProps = { prefs, catalog: waiting ? loaded : catalog, update, show, launch }
  if (playing)
    return (
      <Hud
        session={playing}
        leave={() => {
          engine.switch()
          setPlaying(undefined)
          show('home')
        }}
      />
    )
  return (
    <Lobby
      {...props}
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
  const ui = document.querySelector<HTMLDivElement>('#ui')!
  const canvas = document.querySelector('canvas')!
  try {
    await prepareTransport()
    const catalog: Catalog = await arenaData('/api/catalog', { signal: AbortSignal.timeout(12000) }).then(
      (r) => r.json(),
    )
    await document.fonts.load('700 226px "Barlow Condensed"')
    const engine = new Engine(canvas, catalog, readPrefs(catalog))
    render(<App engine={engine} />, ui)
  } catch (error) {
    console.error(error)
    render(
      <section class="scrim">
        <div class="popup">
          <div class="pop-body">
            <h2>Unable to start</h2>
            <p>
              Beezers needs a connection to the game server and WebGL 2 graphics. Check the server and browser
              graphics settings, then retry.
            </p>
            <button class="primary" onClick={() => location.reload()}>
              Retry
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
