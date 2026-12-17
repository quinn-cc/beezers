import app from '../../package.json' with { type: 'json' }
import build from '../shared/build.json' with { type: 'json' }

// The client build can differ from the connected server or available download.
export const gameVersion = build.nightly
  ? app.version + ' · Nightly #' + build.nightly + (build.attempt > 1 ? '.' + build.attempt : '')
  : app.version
export const gameTitle = 'Beezers - ' + gameVersion
