// The production host runs the compiled worker directly. This entry only
// registers the project's TypeScript loader for source-tree development.
import { tsImport } from 'tsx/esm/api'
await tsImport('./mod-worker.ts', import.meta.url)
