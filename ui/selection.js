// Selections are snapshots. Rebuilding a selection by looking up its path in
// fresh results would silently authorize the next version of a document.
export const knownVersion = file => typeof file?.version === 'string' && file.version.trim() !== ''
export const pin = file => ({ ...file })
export function matches(file, current) {
  return knownVersion(file) && file.version === current?.version &&
    file.workspaceId === current.workspaceId && file.workspacePath === current.workspacePath && file.path === current.path
}
export function changedFiles(selected, files) {
  const current = new Map(files.map(file => [file.path, file]))
  return selected.filter(file => !matches(file, current.get(file.path)))
    .map(file => ({ file, current: current.get(file.path) }))
}
export function versionLabel(file) {
  const v = file?.version ?? ''
  return v.length > 18 ? v.slice(0, 7) + '…' + v.slice(-6) : v
}
export function sizeLabel(bytes) {
  if (bytes < 1024) return bytes + ' B'
  return bytes < 1024 ** 2 ? Math.ceil(bytes / 1024) + ' KB' : (bytes / 1024 ** 2).toFixed(1) + ' MB'
}
export function moveFile(files, from, to) {
  const next = files.slice()
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}
export function draftKey(id, file) {
  return JSON.stringify([id, file?.path || ''])
}

// Compare bytes only for equal-size candidates. Small slices bound memory
// usage and also work in WebViews without a secure-context digest API.
async function sameContent(a, b) {
  if (a.size !== b.size) return false
  const chunk = 256 * 1024
  for (let i = 0; i < a.size; i += chunk) {
    const pair = await Promise.all([a, b].map(async file => new Uint8Array(await file.slice(i, i + chunk).arrayBuffer())))
    if (!pair[0].every((v, n) => v === pair[1][n])) return false
  }
  return true
}
export async function mergeAttachments(previous, batch) {
  const files = previous.slice()
  const duplicates = []
  for (const file of batch) {
    let found = false
    for (const old of files) {
      if (await sameContent(old, file)) { found = true; break }
    }
    if (found) duplicates.push(file.name)
    else files.push(file)
  }
  return { files, duplicates }
}
export async function checkAttachments(files) {
  for (const file of files) {
    try { await file.slice(0, 1).arrayBuffer() } catch { return file }
  }
}
