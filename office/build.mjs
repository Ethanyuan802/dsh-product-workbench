import { mkdir, readdir, unlink, readFile, writeFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'

const source = new URL('./src/', import.meta.url)
const output = new URL('./lib/', import.meta.url)
await mkdir(output, { recursive: true })
const names = await readdir(source)
for (const name of await readdir(output)) {
  if (name.endsWith('.js') && !names.includes(name.slice(0,-3)+'.ts')) await unlink(new URL(name,output))
}
for (const name of names.sort()) {
  if (!name.endsWith('.ts') || name.endsWith('.d.ts')) continue
  const file = new URL(name, source)
  const code = stripTypeScriptTypes(await readFile(file, 'utf8'), { mode: 'transform' })
    .replaceAll('../../knowledge/src/extract.ts','./quality-extract.js')
    .replace(/(\bfrom\s+['"]\.\/[a-zA-Z0-9-]+)\.ts(?=['"])/gu, '$1.js')
  await writeFile(new URL(name.replace(/\.ts$/u, '.js'), output), code)
}

// The review tool and search must parse Office references identically.
for (const name of ['extract','limits']) {
  const file=new URL('../knowledge/src/'+name+'.ts',import.meta.url)
  const code=stripTypeScriptTypes(await readFile(file,'utf8'),{mode:'transform'})
    .replaceAll('./limits.ts','./quality-limits.js')
  await writeFile(new URL('quality-'+name+'.js',output),code)
}
