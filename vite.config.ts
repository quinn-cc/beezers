import { defineConfig } from 'vite'
import { existsSync, readFileSync } from 'node:fs'
import { exampleZip, referenceZip, starterZip, agentGuide } from './scripts/mod-files.js'

const modDownloads = {
  'examples/AGENTS.md': agentGuide,
  'examples/afterglow-starter.zip': starterZip,
  'examples/afterglow.beezers.zip': exampleZip,
  'examples/beezers-mod-reference.zip': referenceZip,
}

// Reuse one set of notices in the hosted game, practice edition and offline clients.
function webLicenses() {
  const read = (file: string) => readFileSync(file, 'utf8')
  const notices = [
    'Beezers',
    read('LICENSE'),
    read('public/sounds/NOTICE.txt'),
    read('public/sounds/MPL-2.0.txt'),
  ]
  for (const name of [
    'three',
    'acorn',
    'fflate',
    '@noble/hashes',
    'lucide-preact',
    'preact',
    'zod',
    '@fontsource/barlow',
    '@fontsource/barlow-condensed',
    '@fontsource/cinzel',
  ])
    notices.push(name + '\n' + read('node_modules/' + name + '/LICENSE'))
  return notices.join('\n\n')
}

export default defineConfig({
  plugins: [
    {
      name: 'web-licenses',
      configureServer(server) {
        server.middlewares.use('/licenses.txt', (_req, res) => {
          res.setHeader('Content-Type', 'text/plain; charset=utf-8')
          res.end(webLicenses())
        })
      },
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'licenses.txt', source: webLicenses() })
      },
    },
    {
      name: 'mod-downloads',
      configureServer(server) {
        for (const [fileName, make] of Object.entries(modDownloads))
          server.middlewares.use('/' + fileName, (_req, res) => {
            res.setHeader(
              'Content-Type',
              fileName.endsWith('.md') ? 'text/plain; charset=utf-8' : 'application/zip',
            )
            res.end(make())
          })
      },
      generateBundle() {
        for (const [fileName, make] of Object.entries(modDownloads))
          this.emitFile({ type: 'asset', fileName, source: make() })
      },
    },
    {
      name: 'optional-model-gallery',
      apply: 'build',
      generateBundle() {
        // Keep the separate GLBs out of the game download. The standalone
        // gallery gets its own page, with an external script under the host CSP.
        for (const page of ['garage', 'graphics']) {
          const path = 'artifacts/Beezers-' + page + '.html'
          if (!existsSync(path)) continue
          const single = readFileSync(path, 'utf8')
          const js = single.match(/<script>([\s\S]+?)<\/script>/)?.[1]
          if (!js) throw new Error('Rebuild the standalone ' + page + ' page')
          const html = single.replace(
            '<script>' + js + '</script>',
            '<script src="/' + page + '.js"></script>',
          )
          this.emitFile({ type: 'asset', fileName: page + '.html', source: html })
          this.emitFile({ type: 'asset', fileName: page + '.js', source: js })
        }
      },
    },
  ],
  build: {
    outDir: 'dist/web',
    target: 'es2022',
    // Three's WebGL renderer is the largest shared vendor chunk.
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      input: { index: 'index.html', community: 'community.html' },
      output: {
        codeSplitting: {
          groups: [
            { name: 'three', test: /[\\/]node_modules[\\/]three[\\/]/ },
            { name: 'preact', test: /[\\/]node_modules[\\/](?:lucide-)?preact[\\/]/ },
          ],
        },
      },
    },
  },
})
