import { tr } from '../i18n.js'
import { donationUrl } from '../../shared/support.js'
import { arenaData, practiceSite, phoneApp } from '../transport.js'
import { gameVersion } from '../../shared/version.mjs'
import { useAccount, nativeMenu } from './account.js'
import { quickRequest } from '../join.js'
import { useEffect, useState } from 'preact/hooks'
import {
  UserRound,
  BadgeCheck,
  Bug,
  Download,
  Heart,
  MessageSquarePlus,
  ChevronRight,
  ChevronsRight,
  Flag,
  Keyboard,
  LockKeyhole,
  PackageOpen,
  Maximize,
  Minimize,
  Pencil,
  Play,
  Power,
  Settings,
  Signal,
  SlidersHorizontal,
  UsersRound,
  Volume2,
  VolumeX,
} from 'lucide-preact'
import type { Catalog } from '../../shared/content.js'
import { modeInfo, type JoinRequest } from '../../shared/types.js'
import { ordered, silenced, toggleAudio, type Prefs, type Update } from '../profile.js'
import { Carousel, Emblem, TankIcon } from './common.js'
import { canDrive, tankOffer, tankPrice } from '../../shared/garage.js'

export type Screen =
  | 'report'
  | 'mods'
  | 'account'
  | 'register'
  | 'home'
  | 'garage'
  | 'controls'
  | 'settings'
  | 'pilot'
  | 'rooms'
  | 'guide'
  | 'quick'
export type Launch = (request: JoinRequest, gameCatalog?: Catalog, worldName?: string) => void
export type ServerView =
  | { screen: 'code'; action?: 'join' | 'watch'; worldName?: string }
  | { screen: 'host'; mod?: string }
  | { screen: 'garage'; model: string }

export interface MenuProps {
  prefs: Prefs
  catalog: Catalog
  update: Update
  show: (s: Screen) => void
  launch: Launch
  revealRoom?: () => void
  quit?: () => void
  switchServer?: (url: string, code: string, view?: ServerView) => void
  inviteCode?: string
  serverView?: ServerView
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
            ? tr('Offline ready')
            : ms === undefined
              ? tr('Connecting')
              : ms < 0
                ? tr('Offline')
                : practiceSite()
                  ? tr('Local host')
                  : tr('Online')}
          {!practiceSite() && ms !== undefined && ms >= 0 && <span>{ms} ms</span>}
        </div>
        {account?.enabled && account.secure && !nativeMenu() && (
          <a
            class="quiet community-link"
            href="/community/"
            aria-label={tr('Community')}
            title={tr('Groups and forums')}
          >
            <UsersRound size={18} />
            <span>{tr('Community')}</span>
          </a>
        )}
        {account?.enabled && account.secure && !nativeMenu() && !phoneApp() && (
          <a
            class="quiet community-link feedback-link"
            href="/community/#feedback"
            aria-label={tr('Feedback')}
            title={tr('Suggest a feature or report a bug')}
          >
            <MessageSquarePlus size={18} />
            <span>{tr('Feedback')}</span>
          </a>
        )}
        {!phoneApp() &&
          !nativeMenu() &&
          !practiceSite() &&
          !document.querySelector('meta[name=game-server]') && (
            <a
              class="quiet support-link"
              href={donationUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={tr('Donate')}
              title={tr('Support Beezers on Stripe')}
            >
              <Heart size={17} />
              <span>{tr('Donate')}</span>
            </a>
          )}
      </div>
      {downloads && !nativeMenu() && (
        <a href="/downloads/" class="download-client" title={tr('Beezers for Windows, macOS and Linux')}>
          <span class="download-icon">
            <Download size={22} strokeWidth={2.25} />
          </span>
          <span class="download-message">
            <strong>
              {tr('Download')}
              <span> {tr('for desktop')}</span>
            </strong>
            <small id="desktop-benefits">{tr('Get smoother play and richer graphics.')}</small>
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
      <button
        class="icon"
        onClick={() => show('report')}
        title={tr('Report issue')}
        aria-label={tr('Report issue')}
      >
        <Bug />
      </button>
      {account?.enabled && account.secure && (
        <button
          class={'profile auth-trigger' + (account.player ? ' signed-in' : '')}
          aria-label={account.player ? tr('My account') : tr('Sign in')}
          onClick={() => show('account')}
        >
          {account.player ? <BadgeCheck /> : <UserRound />}
          <span>{account.player ? tr('My account') : tr('Sign in')}</span>
        </button>
      )}
      <button class="profile" onClick={() => show('pilot')} aria-label={tr('Edit pilot')}>
        <Emblem team={catalog.teams[prefs.team]} catalog={catalog} />
        <span>{prefs.name}</span>
        <Pencil size={15} strokeWidth={2.8} />
      </button>
      <button
        class="icon"
        title={silenced(prefs) ? tr('Unmute') : tr('Mute')}
        aria-label={silenced(prefs) ? tr('Unmute') : tr('Mute')}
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
          aria-label={tr('Fullscreen')}
          title={tr('Fullscreen')}
        >
          {fullscreen ? <Minimize /> : <Maximize />}
        </button>
      )}
      <button
        class="icon"
        onClick={() => show('settings')}
        title={tr('Settings')}
        aria-label={tr('Settings')}
      >
        <Settings />
      </button>
    </div>
  )
}
export function Home(
  props: MenuProps & { shown: string; browse: (model: string) => void; garage: () => void },
) {
  const { prefs: p, catalog: c, show, update, launch, shown, browse, garage } = props
  const { account } = useAccount()
  const owned = account?.player ? account.garage?.owned : undefined
  const current = c.models[shown]
  const locked = (id: string) => (canDrive(id, owned) ? undefined : tankOffer(id))
  const offer = locked(shown)
  const choose = (model: string) => {
    if (!canDrive(model, owned)) return browse(model)
    browse('')
    if (model !== p.model) update({ model })
  }
  return (
    <main class="home">
      <TopTools {...props} />
      <nav class="menu" aria-label={tr('Main menu')}>
        <h1>
          <img src="/beezers.svg" alt="Beezers" draggable={false} />
        </h1>
        <div class="buttons">
          <button class="bar go" onClick={() => launch(quickRequest(p, c))}>
            <Play class="lead" fill="currentColor" />
            {tr('Quick Play')}
            <ChevronsRight class="tail" />
          </button>
          <button class="bar" onClick={() => show('rooms')}>
            <UsersRound class="lead" />
            {tr('Multiplayer')}
            <ChevronRight class="tail" />
          </button>
          <button class="bar" onClick={garage}>
            <TankIcon />
            {tr('Garage')}
            <ChevronRight class="tail" />
          </button>
          <button class="bar" onClick={() => show('mods')}>
            <PackageOpen class="lead" />
            {tr('Mod Bank')}
            <ChevronRight class="tail" />
          </button>
          <button class="bar" onClick={() => show('guide')}>
            <Flag class="lead" />
            {tr('Flag Guide')}
            <ChevronRight class="tail" />
          </button>
        </div>
        <button
          class="match-select"
          aria-label={tr('Choose mode and map')}
          title={tr('Quick Play mode, map and bots')}
          onClick={() => show('quick')}
        >
          <span>{tr(modeInfo[p.mode].name)}</span>
          <i />
          {c.maps[p.map].name}
          {p.difficulty === 'neural' && (
            <>
              <i />
              <span>{tr('Neural')}</span>
            </>
          )}
          <SlidersHorizontal size={17} />
        </button>
      </nav>
      <div class="model-nav">
        <Carousel
          models={ordered(c.models)}
          model={current}
          choose={choose}
          describe={(model) => {
            const item = locked(model.id)
            return item
              ? tr('Preview ') + model.name + ', locked, ' + tankPrice(item)
              : tr('Choose ') + model.name
          }}
          caption={
            <div class="tank-caption" aria-live="polite" aria-atomic="true">
              {offer ? (
                <button
                  aria-label={tr('View ') + current.name + tr(' in Garage, locked, ') + tankPrice(offer)}
                  title={tr('View ') + current.name + tr(' in Garage')}
                  onClick={garage}
                >
                  <strong>{current.name}</strong>
                  <span class="tank-price">
                    <LockKeyhole aria-hidden="true" />
                    {tankPrice(offer)}
                  </span>
                </button>
              ) : shown !== p.model ? (
                <button aria-label={tr('Equip ') + current.name} onClick={() => choose(shown)}>
                  <strong>{current.name}</strong>
                  <span class="tank-price">{tr('Equip')}</span>
                </button>
              ) : (
                <strong>{current.name}</strong>
              )}
            </div>
          }
        />
      </div>
      <div class="corner-left">
        <Connection />
      </div>
      <div class="corner-right">
        <span class="game-version">v{gameVersion}</span>
        <button
          class="quiet"
          aria-label={tr('Controls')}
          title={tr('Controls')}
          onClick={() => show('controls')}
        >
          <Keyboard size={21} /> <span>{tr('Controls')}</span>
        </button>
        {props.quit && (
          <button class="quiet" aria-label={tr('Quit')} title={tr('Quit')} onClick={props.quit}>
            <Power size={19} /> <span>{tr('Quit')}</span>
          </button>
        )}
      </div>
    </main>
  )
}
