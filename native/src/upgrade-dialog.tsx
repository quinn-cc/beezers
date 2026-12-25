import { tr } from '../../src/client/i18n.js'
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
      title={failed ? tr('Update interrupted') : tr('Game update')}
      close={dismiss}
      extra={'upgrade-dialog' + (stage === 'install' ? ' installing' : '')}
    >
      <div class="stack">
        <div class="upgrade-title">
          <Download aria-hidden="true" />
          <div>
            <h3>Beezers {version}</h3>
            <p>
              {tr('Installed')} {current} · {size}
            </p>
          </div>
        </div>
        {busy ? (
          <div class="upgrade-meter" role="status">
            <progress value={percent} max={100} aria-label={tr('Download progress')} />
            {stage === 'install'
              ? target === 'linux'
                ? tr('Installing Beezers…')
                : tr('Opening the system installer…')
              : percent === 100
                ? tr('Verifying download…')
                : tr('Downloading · ') + percent + '%'}
          </div>
        ) : failed ? (
          <p role="alert">
            {state.problem === 'verify'
              ? tr('The download failed verification. Beezers discarded the file. Try downloading it again.')
              : state.problem === 'install'
                ? tr('The installer couldn’t finish. Check your system permissions and free disk space.')
                : tr(
                    'The download couldn’t finish. Check your connection and free disk space, or try again later.',
                  )}
          </p>
        ) : (
          <p>
            {target === 'linux'
              ? tr('Install the new version for this user and restart Beezers.')
              : tr(
                  'Beezers will verify the download, open the installer and close the game. Follow the system prompts to finish.',
                )}{' '}
            {tr('Your settings will be kept.')}
          </p>
        )}
        {stage !== 'install' && (
          <div class="actions">
            <button data-ui-sound="drop" class="secondary" onClick={dismiss}>
              {busy ? tr('Cancel download') : tr('Later')}
            </button>
            {!busy && (
              <button class="primary" onClick={start}>
                {failed ? <RotateCw /> : <Download />}
                {failed ? tr('Try again') : tr('Update now')}
              </button>
            )}
          </div>
        )}
      </div>
    </Popup>
  )
}
