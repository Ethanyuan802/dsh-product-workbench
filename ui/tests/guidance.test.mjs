import { test } from 'node:test'
import assert from 'node:assert/strict'
import { entries, en, zh } from '../locales.js'
import { guidance, launch } from '../workflows.js'
import { apply as task } from '../../presets/task.js'
import { apply as material } from '../../presets/material.js'

test('Guidance is an agent-scoped system instruction for every task, including weekly and decks', () => {
  assert.equal(zh['task.guide'], '引导模式')
  assert.equal(en['task.guide'], 'Guided mode')
  assert.equal(zh['task.guideText'], undefined)
  assert.equal(entries.length, 9)
  for (const { id } of entries) {
    const agent = {}
    let provider
    const ctx = {
      productPmKnowledge: { isGuided: (a, key) => a === agent && key === id },
      systemPrompt: { section: section => { provider = section.text } },
    }
    if (id.startsWith('task-')) task(ctx, { taskId: id })
    else material(ctx, { materialId: id })
    const active = provider({ agent })
    const normal = provider({ agent: {} })
    assert.match(active, /当前已开启引导模式/)
    assert.match(active, /每轮只问一件事/)
    assert.doesNotMatch(active, /收到简短主题即开始|只给主题就按拟议场景/)
    if (id === 'task-weekly') assert.match(active, /本人本周实际完成/)
    assert.equal(provider({}), normal)
    assert.doesNotMatch(normal, /当前已开启引导模式/)
    for (const s of [active, normal]) assert.match(s, /默认只用本次输入/)
  }
})

function setup(fail = false) {
  const ops = []
  const ctx = {
    layout: { beginNavigation: () => new AbortController().signal },
    sessions: {
      create: async () => 'new-session',
      list: { getSnapshot: () => ({byId: {'new-session': {cwd: '/work'}}}) },
      retain: () => ({release: () => ops.push('release')}),
      binding: sessionId => ({sessionId}),
    },
    remote: {productPmKnowledge: {deliveryAction: async (session, json) => {
      const request = JSON.parse(json)
      ops.push([session, request])
      return {ok: true, value: JSON.stringify(fail ? {error: 'GUIDE_FAILED'} : {enabled: request.enabled})}
    }}},
    conversation: {input: {requestDraftInitialization: (_, {prompt}) => { ops.push(prompt); return 'applied' }}},
    uiWorkspace: {openSession: () => ops.push('open')},
  }
  return {ctx, ops}
}
const docs = {path:'/work', workspaceId:'current'}
const id = 'task-requirements'
const draft = '  预约管理\n  仅移动端 '
test('The owner preference is acknowledged before opening the exact user draft', async () => {
  const {ctx, ops} = setup()
  await launch(ctx, docs, id, draft, new AbortController().signal, true)
  assert.deepEqual(ops, [['new-session', {action:'guidance', preset:id, enabled:true, base:'/work'}], draft, 'open', 'release'])
  assert.equal(await guidance(ctx, 'new-session', id, false), false)
})
test('Mode failure never falls back to silently appending a user instruction', async () => {
  const {ctx, ops} = setup(true)
  await assert.rejects(launch(ctx, docs, id, draft, new AbortController().signal, true), /GUIDE_FAILED/)
  assert.equal(ops.length,2)
  assert.equal(ops[1],'release')
  await assert.rejects(guidance(ctx,'new-session',id,true,'/unrelated'),/GUIDE_FAILED/)
  assert.equal(ops.length,2)
})
