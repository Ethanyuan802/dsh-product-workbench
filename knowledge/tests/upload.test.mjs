import { test } from 'node:test'
import assert from 'node:assert/strict'
import { requestId, waitForUpload, reconcile } from '../src/client/upload.ts'
import { TYPERT } from '../src/typert.host.js'
import remote from '../src/typert.remote-client.js'

test('upload reservations support cancellation by client id and old callers in both RPC faces', () => {
  const id = requestId()
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.notEqual(id, requestId())
  for (const method of ['beginUpload', 'beginSourceReplacement', 'uploadResult']) {
    for (const face of [TYPERT.invocations.find(m => m.method === method), remote.methods['productPmKnowledge/' + method]]) {
      for (const strict of [true, false]) {
        const codec = face.input({ strict }).create()
        if (method === 'uploadResult') {
          assert.deepEqual(codec.parse({ uploadId: id }), { uploadId: id })
          assert.equal(codec.safeParse({}).success, false)
          continue
        }
        const original = { fileName: '测试.txt', size: 8 }
        if (method === 'beginSourceReplacement') Object.assign(original, { documentId: requestId(), expectedVersion: 'reviewed' })
        assert.deepEqual(codec.parse(original), original)
        const current = { ...original, clientUploadId: id }
        assert.deepEqual(codec.parse(current), current)
        assert.equal(codec.safeParse({ ...original, clientUploadId: 42 }).success, false)
      }
    }
  }
})

test('a cancelled transfer releases its waiter before a late reply or rejection', async () => {
  for (const early of [true, false]) {
    const controller = new AbortController()
    if (early) controller.abort()
    let reject
    const transport = new Promise((_, fail) => { reject = fail })
    const outcome = waitForUpload(transport, controller.signal, 1000)
    controller.abort()
    await assert.rejects(outcome, { name: 'AbortError' })
    reject(new Error('late rejection'))
    assert.equal(await waitForUpload(Promise.resolve(8), undefined, 1000), 8)
  }
})

test('lost replies are bounded and cleanup retries transport failures only', async () => {
  await assert.rejects(waitForUpload(new Promise(() => {}), undefined, 5), /timed out/)
  let calls = 0
  assert.equal(await reconcile(async () => { if (++calls === 1) throw new Error('lost'); return false }), false)
  assert.equal(calls, 2)
  assert.equal(await reconcile(async () => { calls++; throw new Error('lost') }), undefined)
  assert.equal(calls, 4)
})
