import { parentPort, workerData } from 'node:worker_threads'
import { compileSubmission } from './mod-package.js'
import { Problem } from './db.js'

const { bytes, zip, author, catalog } = workerData
try {
  parentPort!.postMessage({ record: compileSubmission(bytes, zip, author, catalog) })
} catch (e) {
  parentPort!.postMessage({
    message: e instanceof Problem ? e.message : 'The mod failed validation.',
    status: e instanceof Problem ? e.status : 400,
  })
}
