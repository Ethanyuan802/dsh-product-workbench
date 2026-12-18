import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { LlmAdapter, LlmError } from '@deepseek-ai/dsh-llm'
import { runEditorModel } from '../src/editor-model.ts'

const draft = { system: '审校汇报，检查条件和结论。', text: '第一段\n第二段' }
const route = { provider: 'test-provider', model: 'test-model' }
const end = kind => ({ type: 'finish', reason: { kind } })
const visible = { type: 'text-delta', index: 1, text: '正文核查' }
function scope(stream, ac = new AbortController()) {
  const session = { id: 'test-session', requestHeader: () => ({ config: route }) }
  const agent = { session, model: { current: () => ({ provider: 'next', model: 'other' }) } }
  return [{get: key => key === 'llm' ? {stream} : undefined}, {agent, signal: ac.signal}]
}

test('Uses an independent DSH runtime stream on the active route, without tools or session history', async () => {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  let options
  class ReviewAdapter extends LlmAdapter {
    async *stream(request) {
      options = request
      yield { type: 'reasoning-delta', index: 0, text: 'PRIVATE' }
      yield visible
      yield { type: 'block-end', index: 1, block: { type: 'text', text: '正文核查' } }
      yield end('stop')
    }
  }
  const dispose = ctx.llm.registerAdapter([route.provider], new ReviewAdapter())
  try {
    const [,exec] = scope()
    const answer = await runEditorModel(ctx,exec,draft)
    assert.deepEqual(answer, {ok:true,text:'正文核查',model:route.model})
    assert.equal(options.provider, route.provider)
    assert.equal(options.sessionId, exec.agent.session.id)
    assert.equal(options.purpose, 'product-workbench-editor')
    assert.equal(options.system, draft.system)
    assert.deepEqual(options.messages, [{role:'user',content:[{type:'text',text:draft.text}]}])
    assert.deepEqual(options.tools, [])
    assert.equal(options.toolHistory,undefined)
  } finally {
    dispose()
  }
})

test('Preserves the selected effort and never falls through to another provider or workspace', async () => {
  let seen
  const [ctx,exec]=scope(async function*(request) { seen=request; yield visible; yield end('stop') })
  exec.agent.session.requestHeader=()=>undefined
  exec.agent.model.current=()=>({...route, reasoningEffort:'high'})
  assert.equal((await runEditorModel(ctx,exec,draft)).ok,true)
  assert.equal(seen.reasoningEffort,'high')
  const unavailable={ok:false,reason:'unavailable'}
  assert.deepEqual(await runEditorModel(ctx,{signal:exec.signal},draft),unavailable)
  exec.agent.ctx={get:()=>undefined}
  assert.deepEqual(await runEditorModel(ctx,exec,draft),unavailable)
  delete exec.agent.ctx
  exec.agent.model.current=()=>undefined
  assert.deepEqual(await runEditorModel(ctx,exec,draft),unavailable)
  assert.deepEqual(await runEditorModel(ctx,exec,{...draft,text:'  '}),{ok:false,reason:'invalid'})
})

test('Never reports a partial, failed, tool-emitting or empty stream as a review', async () => {
  for (const [chunks,reason,detail] of [
    [[visible],'incomplete','missing-finish'], [[visible,end('max-tokens')],'incomplete','max-tokens'],
    [[end('stop')],'incomplete','empty'], [[visible,end('aborted')],'cancelled'],
    [[visible,end('error')],'failed'], [[visible,end('tool-calls')],'incomplete','tool-calls'],
    [[visible,{type:'tool-call-delta',index:2,id:'unexpected',argumentsDelta:'{}'},end('stop')],'incomplete','unexpected-block'],
    [[visible,end('stop'),visible],'incomplete','after-finish'],
    [[visible,end('secret raw unknown reason')],'incomplete','unknown-finish'],
    [[{type:'reasoning-delta',index:0,text:'PRIVATE'},end('stop')],'incomplete','reasoning-only'],
  ]) {
    const result = await runEditorModel(...scope(async function*(){yield* chunks}),draft)
    assert.deepEqual(result,{ok:false,reason,...(detail ? {detail} : {})})
  }
  const result=await runEditorModel(...scope(async function*(){yield visible; throw Error('secret provider diagnostic')}),draft)
  assert.deepEqual(result,{ok:false,reason:'failed'})
})

test('A host adapter balance rejection produces one sanitized terminal result', async () => {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  let calls = 0
  class RejectedAdapter extends LlmAdapter {
    async *stream() {
      calls++
      yield visible
      throw new LlmError('Insufficient Balance PRIVATE', 'ACCOUNT_QUOTA', {status:402, requestId:'PRIVATE'})
    }
  }
  const dispose = ctx.llm.registerAdapter([route.provider], new RejectedAdapter())
  try {
    const [,exec] = scope()
    assert.deepEqual(await runEditorModel(ctx,exec,draft), {ok:false,reason:'quota'})
    assert.equal(calls,1)
  } finally {
    dispose()
  }
})

test('Classifies quota from error finishes or thrown failures without echoing provider details', async () => {
  for (const [failure,reason] of [
    [{code:'ACCOUNT_QUOTA', message:'PRIVATE'},'quota'],
    [{code:'QUOTA', message:'PRIVATE'},'quota'],
    [{code:'UNKNOWN', status:402, message:'PRIVATE'},'quota'],
    [{failure:{code:'UNKNOWN',status:402,message:'PRIVATE'}},'quota'],
    [new Error('ACCOUNT_QUOTA PRIVATE'),'quota'],
    [new Error('HTTP 402 PRIVATE'),'quota'],
    [new Error('provider: Insufficient Balance PRIVATE'),'quota'],
    [{code:'RATE_LIMIT', status:429, message:'rate limit, retry after 402 seconds'},'failed'],
    [{code:'SERVER', status:503, message:'PRIVATE'},'failed'],
  ]) {
    for (const thrown of [true,false]) {
      const args = scope(async function*(){
        yield visible
        if (thrown) throw failure
        yield {type:'finish',reason:{kind:'error',failure}}
      })
      assert.deepEqual(await runEditorModel(...args,draft),{ok:false,reason})
    }
  }
  const ac = new AbortController()
  const args = scope(async function*(){
    ac.abort()
    throw new Error('Insufficient Balance PRIVATE')
  },ac)
  assert.deepEqual(await runEditorModel(...args,draft),{ok:false,reason:'cancelled'})
})

test('Cancels the host stream on deadline or parent cancellation and waits for cleanup', async () => {
  for (const reason of ['timeout','cancelled']) {
    let closed=false
    const ac=new AbortController()
    const args=scope(async function*({signal}){
      try {
        yield visible
        if (reason==='cancelled') ac.abort()
        if (!signal.aborted) await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}))
        yield end('aborted')
      } finally {closed=true}
    },ac)
    const result=await runEditorModel(...args,{...draft,timeoutMs:30})
    assert.deepEqual(result,{ok:false,reason})
    assert.equal(closed,true)
    assert.equal(ac.signal.aborted,reason==='cancelled')
  }
})

test('Only allow accounting metadata after the terminal stop and honor explicit output limits',async()=>{
  let cap
  const args=scope(async function*({maxTokens}) {
    cap=maxTokens
    yield visible
    yield end('stop')
    yield {type:'usage',usage:{inputTokens:100,outputTokens:50}}
  })
  assert.equal((await runEditorModel(...args,draft)).ok,true)
  assert.equal(cap,24576)
  assert.equal((await runEditorModel(...args,{...draft,maxTokens:4096})).ok,true)
  assert.equal(cap,4096)
})
