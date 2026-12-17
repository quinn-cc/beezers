import { Download, RotateCw } from 'lucide-preact'
import { Popup } from '../../src/client/ui/common.js'
import type { UpgradeState } from './ipc.js'

type Props = { state: UpgradeState; dismiss: () => void; start: () => void }
export function UpgradeDialog({ state, dismiss, start }: Props) {
  const { stage, percent, bytes, current, version, target } = state
  const size = Math.ceil(bytes / 1000000) + ' MB'
  const busy = stage === 'download' || stage === 'install'
  const failed = stage === 'failed'
  return (
    <Popup
      title={failed ? 'Update interrupted' : 'Game update'}
      close={dismiss}
      extra={'upgrade-dialog' + (stage === 'install' ? ' installing' : '')}
    >
      <div class="stack">
        <div class="upgrade-title">
          <Download aria-hidden="true" />
          <div>
            <h3>Beezers {version}</h3>
            <p>
              Installed {current} · {size}
            </p>
          </div>
        </div>
        {busy ? (
          <div class="upgrade-meter" role="status">
            <progress value={percent} max={100} aria-label="Download progress" />
            {stage === 'install'
              ? target === 'linux'
                ? 'Installing Beezers…'
                : 'Opening the system installer…'
              : percent === 100
                ? 'Verifying download…'
                : 'Downloading · ' + percent + '%'}
          </div>
        ) : failed ? (
          <p role="alert">
            {state.problem === 'verify'
              ? 'The download failed verification. Beezers discarded the file. Try downloading it again.'
              : state.problem === 'install'
                ? 'The installer couldn’t finish. Check your system permissions and free disk space.'
                : 'The download couldn’t finish. Check your connection and free disk space, or try again later.'}
          </p>
        ) : (
          <p>
            {target === 'linux'
              ? 'Install the new version for this user and restart Beezers.'
              : 'Beezers will verify the download, open the installer and close the game. Follow the system prompts to finish.'}{' '}
            Your settings will be kept.
          </p>
        )}
        {stage !== 'install' && (
          <div class="actions">
            <button data-ui-sound="drop" class="secondary" onClick={dismiss}>
              {busy ? 'Cancel download' : 'Later'}
            </button>
            {!busy && (
              <button class="primary" onClick={start}>
                {failed ? <RotateCw /> : <Download />}
                {failed ? 'Try again' : 'Update now'}
              </button>
            )}
          </div>
        )}
      </div>
    </Popup>
  )
}
