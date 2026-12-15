import { useInviteAddress } from './lan.js'
import type { WaitingRoom } from '../../shared/types.js'
import { ReadyRoom } from './ready.js'
import { AccountProvider, AccountForm, useAccount } from './account.js'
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
        <section class="scrim">
          <div class="popup">
            <div class="pop-body stack">
              <h2>{pending ? 'Joining arena' : 'Unable to join'}</h2>
              {pending && <div class="loader" />}
              {error && <p>{error}</p>}
              {error && (
                <button class="primary" onClick={reload}>
                  Reload game
                </button>
              )}
              <button class="secondary" onClick={cancel}>
                {pending ? 'Cancel' : 'Back'}
              </button>
            </div>
          </div>
        </section>
      )}
    </>
  )
}
