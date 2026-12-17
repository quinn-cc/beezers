import app from '../../package.json' with { type: 'json' }

// The client build can differ from the connected server or available download.
export const gameVersion = app.version
export const gameTitle = 'Beezers - ' + gameVersion
