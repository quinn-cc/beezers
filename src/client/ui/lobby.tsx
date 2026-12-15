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
  error: string
  cancel: () => void
  reload: () => void
}
export function Lobby(props: LobbyProps) {
  const { screen, prefs, update, show, sound, gpu, pending, error, cancel, reload } = props
  const close = () => show('home')
  return (
    <>
      {screen === 'garage' ? <GarageMenu {...props} /> : <Home {...props} />}
      {screen === 'controls' && <ControlsHelp close={close} update={update} prefs={prefs} />}
      {screen === 'pilot' && <PilotForm {...props} close={close} />}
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
