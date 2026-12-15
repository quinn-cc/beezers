import {
  nameClaimed,
  membershipEnded,
  sessionEnded,
  registeredName,
  groupRequired,
} from '../../shared/community.js'
import { useInviteAddress } from './lan.js'
import type { WaitingRoom } from '../../shared/types.js'
import { ReadyRoom } from './ready.js'
import { AccountProvider, AccountForm, useAccount, nativeMenu } from './account.js'
import { Popup } from './common.js'
import { GarageMenu, Home, type MenuProps, type Screen } from './home.js'
import { ControlsHelp, PilotForm, Settings } from './options.js'
import { Guide } from './guide.js'
import { Quick } from './quick.js'
import { Rooms } from './rooms.js'
import type { Adapter } from '../render/gpu/profile.js'
import type { SoundPanel as Sound } from './contract.js'

export type LobbyProps = MenuProps & {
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
  return (
    <AccountProvider>
      <Content {...input} />
    </AccountProvider>
  )
}
function Content(input: LobbyProps) {
  useInviteAddress()
  const { account } = useAccount()
  const player = account?.player
  const props = player ? { ...input, prefs: { ...input.prefs, name: player.name } } : input
  const { screen, prefs, update, show, sound, gpu, pending, error, cancel, reload } = props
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
      {screen === 'garage' ? <GarageMenu {...props} /> : <Home {...props} />}
      {screen === 'controls' && <ControlsHelp close={close} update={update} prefs={prefs} />}
      {screen === 'pilot' && <PilotForm {...props} close={close} />}
      {(screen === 'account' || screen === 'register') && (
        <Popup title={player ? 'My account' : 'Player account'} close={close} extra="account">
          <AccountForm
            start={screen === 'register' ? 'register' : 'login'}
            initialName={prefs.name}
            done={close}
          />
        </Popup>
      )}
      {screen === 'settings' && <Settings {...props} gpu={gpu} sound={sound} close={close} />}
      {screen === 'quick' && <Quick {...props} close={close} />}
      {screen === 'rooms' && <Rooms {...props} close={close} />}
      {screen === 'guide' && <Guide {...props} close={close} />}
      {(pending || error) && (
        <Popup
          title={pending ? 'Joining arena' : disconnected ? 'Disconnected' : 'Unable to join'}
          close={cancel}
        >
          <div class="stack">
            {pending && <div class="loader" />}
            {error && <p>{error}</p>}
            {needsAccount ? (
              <>
                {!player && account?.secure && (
                  <button class="primary" onClick={() => recover('account')}>
                    Sign in to play
                  </button>
                )}
                {reserved && (
                  <button class="secondary" onClick={() => recover('pilot')}>
                    Change pilot name
                  </button>
                )}
                {restricted && player && nativeMenu() && (
                  <p>Ask the host to check your access before rejoining.</p>
                )}
                {restricted && player && !nativeMenu() && (
                  <a class="secondary" href="/community/#groups">
                    View group invitations
                  </a>
                )}
              </>
            ) : (
              error &&
              !disconnected && (
                <button class="primary" onClick={reload}>
                  Reload game
                </button>
              )
            )}
            <button class={disconnected ? 'primary' : 'secondary'} onClick={cancel}>
              {pending ? 'Cancel' : disconnected ? 'Main menu' : 'Back'}
            </button>
          </div>
        </Popup>
      )}
    </>
  )
}
