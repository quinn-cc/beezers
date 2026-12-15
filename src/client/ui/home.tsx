import { arenaData, practiceSite, phoneApp } from '../transport.js'
import { useAccount, nativeMenu } from './account.js'
import { lineupRules } from '../../shared/layout.js'
import { useEffect, useState } from 'preact/hooks'
import {
  UserRound,
  BadgeCheck,
  Download,
  Heart,
  MessageSquarePlus,
  ChevronRight,
  ChevronsRight,
  Flag,
  Keyboard,
  Maximize,
  Minimize,
  Pencil,
  Play,
  Settings,
  Signal,
  SlidersHorizontal,
  UsersRound,
  Volume2,
  VolumeX,
} from 'lucide-preact'
import type { Catalog, Rules } from '../../shared/content.js'
import { modeInfo, PROTOCOL, type JoinRequest } from '../../shared/types.js'
import { ordered, silenced, toggleAudio, type Prefs, type Update } from '../profile.js'
import { Carousel, Emblem, TankIcon, TeamPick } from './common.js'

export type Screen =
  'account' | 'register' | 'home' | 'garage' | 'controls' | 'settings' | 'pilot' | 'rooms' | 'guide' | 'quick'
export type Launch = (request: JoinRequest, gameCatalog?: Catalog) => void
export interface MenuProps {
  prefs: Prefs
  catalog: Catalog
  update: Update
  show: (s: Screen) => void
  launch: Launch
  switchServer?: (url: string, code: string) => void
  inviteCode?: string
}
export function joinPrefs(p: Prefs, c: Catalog) {
  return {
    op: 'join',
    version: PROTOCOL,
    revision: c.revision,
    name: p.name,
    team: p.team,
    model: p.model,
  } as const
}
export function newRules(p: Prefs, c: Catalog): Rules {
  const mode = p.mode
  const goal = mode === c.defaults.mode ? c.defaults.goal : modeInfo[mode].goal
  return {
    ...c.defaults,
    difficulty: p.difficulty,
    mode,
    goal,
    map: p.map,
    ...lineupRules(c, c.maps[p.map]),
  }
}
function Connection() {
  const { account } = useAccount()
  const [ms, set] = useState<number>()
  const [downloads, setDownloads] = useState(false)
  useEffect(() => {
    if (phoneApp()) return
    let done = false
    const ping = async () => {
      const now = performance.now()
      try {
        const r = await arenaData('/health', { signal: AbortSignal.timeout(4500) })
        const health = await r.json()
        const timing = performance
          .getEntriesByName(new URL('/health', location.origin).href, 'resource')
          .at(-1) as PerformanceResourceTiming | undefined
        const elapsed = timing && timing.startTime >= now - 1 ? timing.duration : performance.now() - now
        if (!done) {
          set(health.status === 'up' ? Math.round(elapsed) : -1)
          setDownloads(!!health.downloads && !document.querySelector('meta[name=game-server]'))
        }
      } catch {
        if (!done) set(-1)
      }
    }
    void ping()
    const interval = setInterval(ping, 12000)
    return () => {
      done = true
      clearInterval(interval)
    }
  }, [])
  return (
    <div class={'network-tools' + (downloads ? ' with-desktop' : '')}>
      <div class="connection-actions">
        <div class={'online ' + (ms === -1 ? 'offline' : '')}>
          <Signal size={18} strokeWidth={3} />
          {phoneApp()
            ? 'Offline ready'
            : ms === undefined
              ? 'Connecting'
              : ms < 0
                ? 'Offline'
                : practiceSite()
                  ? 'Local host'
                  : 'Online'}
          {!practiceSite() && ms !== undefined && ms >= 0 && <span>{ms} ms</span>}
        </div>
        {account?.enabled && account.secure && !nativeMenu() && (
          <a class="quiet community-link" href="/community/" aria-label="Community" title="Groups and forums">
            <UsersRound size={18} />
            <span>Community</span>
          </a>
        )}
        {account?.enabled && account.secure && !nativeMenu() && !phoneApp() && (
          <a
            class="quiet community-link feedback-link"
            href="/community/#feedback"
            aria-label="Feedback"
            title="Suggest a feature or report a bug"
          >
            <MessageSquarePlus size={18} />
            <span>Feedback</span>
          </a>
        )}
        {!phoneApp() &&
          !nativeMenu() &&
          !practiceSite() &&
          !document.querySelector('meta[name=game-server]') && (
            <a
              class="quiet support-link"
              href="/community/#support"
              aria-label="Support me"
              title="Support Beezers"
            >
              <Heart size={17} />
              <span>Support me</span>
            </a>
          )}
      </div>
      {downloads && !nativeMenu() && (
        <a href="/downloads/" class="download-client" title="Beezers for Windows, macOS and Linux">
          <span class="download-icon">
            <Download size={22} strokeWidth={2.25} />
          </span>
          <span class="download-message">
            <strong>
              Download<span> for desktop</span>
            </strong>
            <small id="desktop-benefits">Get smoother play and richer graphics.</small>
          </span>
          <ChevronRight class="download-next" size={18} />
        </a>
      )}
    </div>
  )
}
export function TopTools({ prefs, update, show, catalog }: MenuProps) {
  const { account } = useAccount()
  const [fullscreen, setFull] = useState(!!document.fullscreenElement)
  useEffect(() => {
    const listener = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', listener)
    return () => document.removeEventListener('fullscreenchange', listener)
  }, [])
  return (
    <div class="tools">
      {account?.enabled && account.secure && (
        <button
          class={'profile auth-trigger' + (account.player ? ' signed-in' : '')}
          aria-label={account.player ? 'My account' : 'Sign in'}
          onClick={() => show('account')}
        >
          {account.player ? <BadgeCheck /> : <UserRound />}
          <span>{account.player ? 'My account' : 'Sign in'}</span>
        </button>
      )}
      <button class="profile" onClick={() => show('pilot')} aria-label="Edit pilot">
        <Emblem team={catalog.teams[prefs.team]} catalog={catalog} />
        <span>{prefs.name}</span>
        <Pencil size={15} strokeWidth={2.8} />
      </button>
      <button
        class="icon"
        title={silenced(prefs) ? 'Unmute' : 'Mute'}
        aria-label={silenced(prefs) ? 'Unmute' : 'Mute'}
        onClick={() => update(toggleAudio(prefs))}
      >
        {silenced(prefs) ? <VolumeX /> : <Volume2 />}
      </button>
      {!phoneApp() && document.fullscreenEnabled && (
        <button
          class="icon screen"
          onClick={() => {
            void (
              fullscreen ? document.exitFullscreen() : document.documentElement.requestFullscreen()
            ).catch(() => {})
          }}
          aria-label="Fullscreen"
          title="Fullscreen"
        >
          {fullscreen ? <Minimize /> : <Maximize />}
        </button>
      )}
      <button class="icon" onClick={() => show('settings')} title="Settings" aria-label="Settings">
        <Settings />
      </button>
    </div>
  )
}
export function Home(props: MenuProps) {
  const { prefs: p, catalog: c, show, update, launch } = props
  return (
    <main class="home">
      <TopTools {...props} />
      <nav class="menu" aria-label="Main menu">
        <h1>
          <img src="/beezers.svg" alt="Beezers" draggable={false} />
        </h1>
        <div class="buttons">
          <button
            class="bar go"
            onClick={() => launch({ ...joinPrefs(p, c), action: 'quick', rules: newRules(p, c) })}
          >
            <Play class="lead" fill="currentColor" />
            Quick Play
            <ChevronsRight class="tail" />
          </button>
          <button class="bar" onClick={() => show('rooms')}>
            <UsersRound class="lead" />
            Multiplayer
            <ChevronRight class="tail" />
          </button>
          <button class="bar" onClick={() => show('garage')}>
            <TankIcon />
            Garage
            <ChevronRight class="tail" />
          </button>
          <button class="bar" onClick={() => show('guide')}>
            <Flag class="lead" />
            Flag Guide
            <ChevronRight class="tail" />
          </button>
        </div>
        <button
          class="match-select"
          aria-label="Choose mode and map"
          title="Quick Play mode, map and bots"
          onClick={() => show('quick')}
        >
          <span>{modeInfo[p.mode].name}</span>
          <i />
          {c.maps[p.map].name}
          {p.difficulty === 'neural' && (
            <>
              <i />
              <span>Neural</span>
            </>
          )}
          <SlidersHorizontal size={17} />
        </button>
      </nav>
      <div class="model-nav">
        <Carousel
          models={ordered(c.models)}
          model={c.models[p.model]}
          choose={(model) => update({ model })}
        />
      </div>
      <div class="corner-left">
        <Connection />
      </div>
      <div class="corner-right">
        <button class="quiet" aria-label="Controls" title="Controls" onClick={() => show('controls')}>
          <Keyboard size={21} /> <span>Controls</span>
        </button>
      </div>
    </main>
  )
}

export function GarageMenu({ show, catalog: c, prefs: p, update }: MenuProps) {
  const models = ordered(c.models)
  const current = c.models[p.model]
  const styles = Object.values(c.flags)
    .filter((f) => f.appearance)
    .sort((a, b) => a.name.localeCompare(b.name))
  return (
    <main class="garage-menu">
      <div class="garage-list">
        <h2>Garage</h2>
        <h3>Tank model</h3>
        <div class="vehicle-grid">
          {models.map((m) => (
            <button
              key={m.id}
              onClick={() => update({ model: m.id })}
              aria-pressed={m.id === p.model}
              class={m.id === p.model ? 'chosen' : ''}
            >
              <span>{m.number}</span>
              {m.name}
              <TankIcon />
            </button>
          ))}
        </div>
        <p>{current.summary} All models handle the same.</p>
        <h3>Preferred team</h3>
        <TeamPick
          team={p.team}
          catalog={c}
          ids={ordered(c.teams).map((t) => t.id)}
          change={(team) => update({ team })}
        />
        <p>
          <b>{c.teams[p.team].name}</b> · Used in Quick Play. Pick your side when you join a multiplayer game.
        </p>
        {styles.length > 0 && (
          <label class="flag-fit">
            <span>Flag preview</span>
            <select
              aria-label="Flag preview"
              value={p.previewFlag}
              onChange={(e) => update({ previewFlag: e.currentTarget.value })}
            >
              <option value="">Standard</option>
              {styles.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} · {f.code}
                </option>
              ))}
            </select>
          </label>
        )}
        <button class="primary" onClick={() => show('home')}>
          Done
        </button>
      </div>
      <div class="model-nav">
        <Carousel models={models} model={current} choose={(model) => update({ model })} />
      </div>
      <div class="corner-right">
        <span class="quiet">Drag to rotate</span>
      </div>
    </main>
  )
}
