import app from '../../package.json' with { type: 'json' }
import stamp from './build.json' with { type: 'json' }

// Each channel has a stable installation name and a versioned display title.
export const { appName, nightly, attempt } = stamp
export const version = app.version
export const gameVersion = nightly
  ? version + ' · Nightly #' + nightly + (attempt > 1 ? '.' + attempt : '')
  : version
export const gameTitle = 'Beezers - ' + gameVersion
