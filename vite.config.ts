import { defineConfig } from 'vite'
import { existsSync, readFileSync } from 'node:fs'
import { exampleZip, referenceZip } from './scripts/mod-files.js'

const modDownloads = {
  'examples/afterglow.beezers.zip': exampleZip,
  'examples/beezers-mod-reference.zip': referenceZip,
}

export default defineConfig({
  plugins: [
    {
      name: 'mod-downloads',
      configureServer(server) {
        for (const [fileName, make] of Object.entries(modDownloads))
          server.middlewares.use('/' + fileName, (_req, res) => {
            res.setHeader('Content-Type', 'application/zip')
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
            { name: 'preact', test: /[\\/]node_modules[\\/]preact[\\/]/ },
          ],
        },
      },
    },
  },
})
