import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const { build } = createRequire(import.meta.url)('esbuild')

const file = name => fileURLToPath(new URL(name, import.meta.url))
const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

await build({
  absWorkingDir: file('.'),
  entryPoints: ['client-entry.js'],
  outfile: 'client.js',
  bundle: true,
  preserveSymlinks: true,
  platform: 'browser',
  format: 'cjs',
  external: ['react'],
  loader: { '.css': 'text', '.png': 'dataurl' },
  banner: {
    js: `window.__ModuleLoader__.load({ id: ${JSON.stringify(manifest.name)}, factory(require) {\nconst module = { exports: {} };`,
  },
  footer: { js: 'return module.exports;\n} });' },
  logLevel: 'warning',
})
