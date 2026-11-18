import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'

const source = new URL('./src/', import.meta.url)
const output = new URL('./lib/', import.meta.url)
await mkdir(output, { recursive: true })
const names = await readdir(source)
for (const name of names.sort()) {
  if (!name.endsWith('.ts') || name.endsWith('.d.ts')) continue
  const file = new URL(name, source)
  const code = stripTypeScriptTypes(await readFile(file, 'utf8'), { mode: 'transform' })
    .replace(/(\bfrom\s+['"]\.\/[a-zA-Z0-9-]+)\.ts(?=['"])/gu, '$1.js')
  await writeFile(new URL(name.replace(/\.ts$/u, '.js'), output), code)
}
