import { Worker } from 'node:worker_threads'
import type { Catalog } from '../../shared/content.js'
import type { ModRecord } from '../../shared/mods.js'
import { Problem } from './db.js'

// Parsing and image normalization must not block the public match clock.
// The worker receives bytes and a catalog copy, never a session or store.
// No submitted file is loaded as a module.
export function validateMod(
  bytes: Uint8Array,
  zip: boolean,
  author: string,
  catalog: Catalog,
  bundledWorker?: string,
) {
  // The desktop executable unpacks its own worker. The standalone server
  // ZIP carries a CommonJS bundle next to Beezers.mjs. Neither path depends
  // on the working directory or a file name from a submission.
  const base = import.meta.url
  const file =
    bundledWorker ??
    new URL(
      base.endsWith('.ts')
        ? './validate-dev.mjs'
        : base.endsWith('.mjs')
          ? './mod-worker.cjs'
          : './mod-worker.js',
      base,
    )
  return new Promise<ModRecord>((resolve, reject) => {
    const worker = new Worker(file, {
      workerData: { bytes, zip, author, catalog },
      env: {},
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 16, stackSizeMb: 3 },
    })
    const fail = () => reject(new Problem('The package exceeded the validation limits.'))
    const timer = setTimeout(() => {
      fail()
      void worker.terminate()
    }, 8000)
    worker.once('message', ({ record, message, status }) => {
      if (record) resolve(record)
      else reject(new Problem(message, status))
    })
    worker.once('error', fail)
    worker.once('exit', () => {
      clearTimeout(timer)
      fail()
    })
  })
}
