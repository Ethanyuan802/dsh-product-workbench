import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changedFiles, knownVersion, matches, moveFile, pin, draftKey, mergeAttachments, checkAttachments } from '../selection.js'
import { preparePrompt, draftStore } from '../workflows.js'
import { zh } from '../locales.js'

const first = { workspaceId: 'one', workspacePath: '/work', path: 'file.docx', version:'A' }
test('A refreshed listing cannot replace an explicitly selected version', () => {
  const row = { ...first }
  const selection = [pin(row)]
  row.version = 'B'
  assert.deepEqual(changedFiles(selection, [row]), [{ file:first, current:row }])
  assert.equal(selection[0].version, 'A')
  assert.deepEqual(changedFiles(selection, []), [{ file:first, current:undefined }])
  assert.deepEqual(changedFiles(selection, [{ ...first }]), [])
  for (const changed of [{ workspaceId:'elsewhere' }, { workspacePath:'/other' }, { path:'next.docx' }, { version:null }])
    assert.equal(matches(first, { ...first, ...changed }), false)
  for (const version of [undefined, null, '', '  ']) assert.equal(knownVersion({version}), false)
})

test('The reordered baseline, archived flag and decision survive the batch boundary', () => {
  const input = Array.from({ length:13 }, (_, i) => ({ ...first, path:i + '.docx', archived:i===5 }))
  const reordered = moveFile(input, 5, 0)
  const prompt = preparePrompt(k => zh[k], {scope:'files', review:true, draft:'只核对范围', files:reordered})
  const batches = JSON.parse(prompt.split('\n\n').at(-1))
  assert.equal(input[0].path, '0.docx')
  assert.deepEqual(batches.map(b => b.files.length), [12,2])
  for (const batch of batches) {
    assert.equal(batch.decision, '只核对范围')
    assert.deepEqual(batch.files[0], {path:'5.docx', version:'A', archived:true})
  }
})

test('Draft names are isolated by task, source, workspace ID and location', () => {
  const drafts = draftStore()
  const workspace = { workspaceId:first.workspaceId, path:first.workspacePath }
  const key = draftKey('task', first)
  const value = { selected:[pin(first)], draft:'review', attachments:[new File(['notes'], 'notes.txt')], guided:true }
  drafts.forProject(workspace).set(key, value)
  assert.equal(drafts.forProject(workspace).get(key), value)
  assert.equal(drafts.forProject(workspace).get(draftKey('other', first)), undefined)
  assert.equal(drafts.forProject(workspace).get(draftKey('task')), undefined)
  assert.equal(drafts.forProject(workspace).get(draftKey('task', {...first, path:'next.docx'})), undefined)
  assert.equal(drafts.forProject({ ...workspace, path:'/other' }).get(key), undefined)
  assert.equal(drafts.forProject({ ...workspace, workspaceId:'other' }).get(key), undefined)
  drafts.retain([])
  assert.equal(drafts.forProject(workspace).get(key), undefined)
})

test('Duplicate content is skipped and same-name changes beyond a slice remain selectable', async () => {
  const start = 'a'.repeat(256 * 1024)
  const one = new File([start, '1'], 'report.txt')
  const two = new File([start, '2'], 'report.txt')
  const copy = new File([start, '1'], 'renamed.txt')
  const { files, duplicates } = await mergeAttachments([one], [copy, two, two])
  assert.deepEqual(files, [one,two])
  assert.deepEqual(duplicates, ['renamed.txt','report.txt'])
  assert.equal(await checkAttachments(files), undefined)
  const unreadable = { slice() { throw new Error('NotReadableError') } }
  assert.equal(await checkAttachments([one, unreadable]), unreadable)
})
