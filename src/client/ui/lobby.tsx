import { tr } from '../i18n.js'
import {
  nameClaimed,
  membershipEnded,
  sessionEnded,
  registeredName,
  groupRequired,
} from '../../shared/community.js'
import { publicArena, publicHost } from '../transport.js'
import { useInviteAddress } from './lan.js'
import type { WaitingRoom } from '../../shared/types.js'
import { ReadyRoom } from './ready.js'
import { Loading, type LoadingState } from './loading.js'
import { AccountProvider, AccountForm, useAccount, nativeMenu } from './account.js'
import { Popup } from './common.js'
import { ManualReport, ReportAction } from './issues.js'
import { Home, type MenuProps, type Screen } from './home.js'
import { GarageMenu } from './garage.js'
import { useLayoutEffect, useState } from 'preact/hooks'
import { canDrive, starterModel } from '../../shared/garage.js'
import { ControlsHelp, PilotForm, Settings } from './options.js'
import { Guide } from './guide.js'
import { Quick } from './quick.js'
import { Rooms } from './rooms.js'
import { ModBank } from './mods.js'
import type { Adapter } from '../render/gpu/profile.js'
import type { SoundPanel as Sound } from './contract.js'

export type LobbyProps = MenuProps & {
  loading?: LoadingState
  serverKey?: string
  displayTank: (model: string) => void
  openCreator?: () => void
  screen: Screen
  gpu: Adapter
  sound: Sound
  pending: boolean
  disconnected?: boolean
  waiting?: WaitingRoom
  error: string
  cancel: () => void
  reload: () => void
}
export function Lobby(input: LobbyProps) {
  const active = input.loading && !(input.waiting && input.loading.cancel) ? input.loading : undefined
  return (
    <>
      {active && <Loading {...active} />}
      {(!active || !input.pending) && (
        <AccountProvider>
          <Content key={input.serverKey} {...input} />
        </AccountProvider>
      )}
    </>
  )
}
function Content(input: LobbyProps) {
  useInviteAddress()
  const { account } = useAccount()
  const player = account?.player
  const { models } = input.catalog
  const model = canDrive(input.prefs.model, player ? account.garage?.owned : undefined)
    ? input.prefs.model
    : starterModel(models)
  const props = { ...input, prefs: { ...input.prefs, model, name: player?.name ?? input.prefs.name } }
  const { screen, prefs, update, show, sound, gpu, pending, error, cancel, reload } = props
  const [preview, inspect] = useState(() =>
    input.serverView?.screen === 'garage'
      ? input.serverView.model
      : (new URLSearchParams(location.search).get('garage') ?? ''),
  )
  const [homePreview, browse] = useState('')
  const [worldMod, chooseMod] = useState('')
  function createWorld(mod: string) {
    if (input.switchServer && !publicHost()) {
      input.switchServer(publicArena, '', { screen: 'host', mod })
      return
    }
    chooseMod(mod)
    show('rooms')
  }
  const visible = screen === 'garage' ? preview : screen === 'home' && !pending ? homePreview : ''
  const shown = Object.hasOwn(models, visible) ? visible : model
  // Viewing a locked style never changes the saved selection or join packet.
  useLayoutEffect(() => {
    if (screen !== 'garage') inspect('')
    if (screen !== 'home' || pending) browse('')
    if (screen !== 'rooms') chooseMod('')
    input.displayTank(shown)
  }, [shown, screen, pending, input.prefs])
  const close = () => show('home')
  const reserved = error === registeredName || error === nameClaimed
  const restricted = error === groupRequired || error === membershipEnded
  const needsAccount = reserved || restricted || error === sessionEnded
  const disconnected = !!input.disconnected && !!error
  const recover = (next: Screen) => {
    cancel()
    show(next)
  }
  if (input.waiting) return <ReadyRoom catalog={props.catalog} waiting={input.waiting} close={cancel} />
  return (
    <>
      {screen === 'rooms' ? (
        <Rooms
          {...props}
          serverView={worldMod ? { screen: 'host', mod: worldMod } : props.serverView}
          close={close}
        />
      ) : screen === 'mods' ? (
        <ModBank
          catalog={props.catalog}
          close={close}
          createWorld={createWorld}
          openCreator={props.openCreator}
        />
      ) : screen === 'garage' ? (
        <GarageMenu {...props} shown={shown} inspect={inspect} />
      ) : (
        <Home
          {...props}
          shown={shown}
          browse={browse}
          garage={() => {
            inspect(shown)
            show('garage')
          }}
        />
      )}
      {screen === 'controls' && <ControlsHelp close={close} update={update} prefs={prefs} />}
      {screen === 'pilot' && <PilotForm {...props} close={close} />}
      {(screen === 'account' || screen === 'register') && (
        <Popup title={player ? tr('My account') : tr('Player account')} close={close} extra="account">
          <AccountForm
            start={screen === 'register' ? 'register' : 'login'}
            initialName={prefs.name}
            done={close}
          />
        </Popup>
      )}
      {screen === 'settings' && <Settings {...props} gpu={gpu} sound={sound} close={close} />}
      {screen === 'report' && <ManualReport close={close} />}
      {screen === 'quick' && <Quick {...props} close={close} />}
      {screen === 'guide' && <Guide {...props} close={close} />}
      {(pending || error) && (
        <Popup
          title={pending ? tr('Joining arena') : disconnected ? tr('Disconnected') : tr('Unable to join')}
          close={cancel}
        >
          <div class="stack">
            {pending && <div class="loader" />}
            {error && <p>{tr(error)}</p>}
            {error && !needsAccount && (
              <ReportAction
                key={error}
                kind="connection"
                reason={error}
                where={disconnected ? 'match' : 'join'}
              />
            )}
            {needsAccount ? (
              <>
                {!player && account?.secure && (
                  <button class="primary" onClick={() => recover('account')}>
                    {tr('Sign in to play')}
                  </button>
                )}
                {reserved && (
                  <button class="secondary" onClick={() => recover('pilot')}>
                    {tr('Change pilot name')}
                  </button>
                )}
                {restricted && player && nativeMenu() && (
                  <p>{tr('Ask the host to check your access before rejoining.')}</p>
                )}
                {restricted && player && !nativeMenu() && (
                  <a class="secondary" href="/community/#groups">
                    {tr('View group invitations')}
                  </a>
                )}
              </>
            ) : (
              error &&
              !disconnected && (
                <button class="primary" onClick={reload}>
                  {tr('Reload game')}
                </button>
              )
            )}
            <button data-ui-sound="drop" class={disconnected ? 'primary' : 'secondary'} onClick={cancel}>
              {pending ? tr('Cancel') : disconnected ? tr('Main menu') : tr('Back')}
            </button>
          </div>
        </Popup>
      )}
    </>
  )
}
