import assert from 'node:assert/strict'
import test from 'node:test'
import X from 'xlsx-populate'
import { handleFill, reconcile } from '../src/fill.ts'
import { readForm } from '../src/fill-sheet.ts'

const book=await X.fromBlankAsync()
const tab=book.sheet(0).name('清单')
tab.range('A2:H2').value([['编号','模块','一级功能','二级功能','功能描述','工时（人月）','单价','总价']])
tab.cell('B3').value('另一个模块')
tab.cell('C12').value('流程')
tab.cell('D12').value('费用申请审批')
tab.cell('F12').value(157732)
tab.cell('G12').value(381506)
tab.cell('H12').formula('F12*G12')
tab.cell('A13').value(2)
tab.cell('D13').value('反馈')
tab.cell('A14').value('不含税金额')
tab.cell('J14').value(1459103)
const bytes=await book.outputAsync()
const signal=new AbortController().signal
const form=await readForm(bytes,signal,'清单')
const input={form:'原表.xlsx',formVersion:'v1',sheet:'清单',refs:[],notice:'请填写 D12:E13',requirement:''}
const model={headerRow:2,columns:{group:'C',title:'D',body:'E'},rows:[
  {id:12,title:'审批',body:'查看申请内容',ref:'通知'},
  {id:13,title:'反馈',body:'反馈审批结果',ref:'通知'},
]}
function fixture({finish='stop',change=false,reply,route={}}={}) {
  let current='v1'
  const requests=[]
  return {requests,fs:{
    resolve:async (name,{cwd})=>({targetKey:cwd ? cwd+'/'+name : name}),
    lstat:async ()=>({type:'file',version:current}),
    contains:(root,file)=>file.targetKey.startsWith(root.targetKey+'/'),
    readBytes:async ()=>bytes,
  },get(name){
    if(name==='agentDefaultModel')return {currentSelection:()=>({provider:'synthetic',model:'fixture',...route})}
    if(name==='llm')return {async *stream(request) {
      requests.push(request)
      if(change) current='v2'
      if(reply){yield* reply(requests.length);return}
      yield {type:'text-delta',text:JSON.stringify(model)}
      yield {type:'finish',reason:{kind:finish}}
    }}
  }}
}
const run=(ctx,patch={})=>handleFill(ctx,'project','generate',{...input,...patch},signal)
test('Explicit ranges constrain both sides, preserve existing text, prefill blanks and never imply human review',async()=>{
  const ctx=fixture()
  const result=await run(ctx)
  assert.equal(result.error,undefined)
  assert.equal(ctx.requests.length,1)
  const [request]=ctx.requests
  assert.equal(request.tools,undefined)
  assert.equal(request.messages.length,1)
  const {table}=JSON.parse(request.messages[0].content[0].text)
  assert.equal(table.length,3)
  assert.doesNotMatch(table.join(''),/157732|381506|1459103|另一个模块|单价|工时|总价/)
  assert.match(table.join(''),/费用申请审批/)
  assert.deepEqual(result.rows.map(row=>[row.id,row.group,row.title,row.body,row.done]),
    [[12,'流程','费用申请审批','查看申请内容',false],[13,'流程','反馈','反馈审批结果',false]])
  assert.equal(result.rows[0].suggestionTitle,'审批')
})
test('Unscoped worksheet and selected references suppress price columns and separate monetary summary rows',async()=>{
  const ctx=fixture()
  const result=await run(ctx,{notice:'请填写功能清单',refs:['参考.xlsx'],refVersions:{'参考.xlsx':'v1'}})
  assert.equal(result.error,undefined)
  const payload=ctx.requests[0].messages[0].content[0].text
  assert.doesNotMatch(payload,/157732|381506|1459103|J14|工时|不含税金额/)
  assert.match(payload,/费用申请审批/)
})
test('Reject omitted, duplicate, invented or out of range rows, broken payloads and restricted mappings',()=>{
  const bad=[{rows:[model.rows[0]]},{rows:[model.rows[0],model.rows[0]]},{rows:[{id:12},{id:13}]},
    {rows:[...model.rows,{...model.rows[1],id:14}]},{headerRow:13},{columns:{group:'C',title:'F',body:'E'}}]
  for (const patch of bad) assert.throws(()=>reconcile(form,JSON.stringify({...model,...patch}),'',false,input.notice))
  assert.throws(()=>reconcile(form,JSON.stringify(model),'',false,'只填 D12:E12'))
  assert.throws(()=>reconcile(form,JSON.stringify(model),'D12:E13 及 D18:E19'))
  assert.equal(reconcile(form,JSON.stringify(model),'只填 D12:E13',false,'原通知 D12:E12').rows.length,2)
})
test('Stale files on either side and incomplete model streams cannot produce a review',async()=>{
  const ctx=fixture()
  assert.equal((await run(ctx,{formVersion:'previous'})).error,'WORKSPACE_CHANGED')
  assert.equal((await run(ctx,{form:'../outside.xlsx'})).error,'INVALID_FILE')
  assert.equal((await run(ctx,{requirement:'F12:G13'})).error,'RESULT')
  assert.equal(ctx.requests.length,0)
  assert.equal((await run(fixture({change:true}))).error,'WORKSPACE_CHANGED')
  for(const finish of ['tool-calls','aborted','error']) assert.equal((await run(fixture({finish}))).error,'MODEL')
})

const delta=text=>({type:'text-delta',text})
const finish=(kind,failure)=>({type:'finish',reason:{kind,failure}})
test('Draft diagnostics distinguish truncated, empty and interrupted output with no extra calls',async()=>{
  for(const [expected,events] of [
    ['MODEL_LIMIT',[delta(JSON.stringify(model)),finish('max-tokens')]],
    ['MODEL_LIMIT',[finish('max-tokens')]],
    ['MODEL_LIMIT',[delta('x'.repeat(180001))]],
    ['MODEL_EMPTY',[delta('  '),finish('stop')]],
    ['MODEL_EMPTY',[{type:'reasoning-delta',text:'private'},finish('stop')]],
    ['MODEL_EMPTY',[finish('error',{code:'EMPTY_RESPONSE'})]],
    ['MODEL',[delta(JSON.stringify(model))]],
    ['MODEL',[{type:'tool-call-delta'}]],
    ['MODEL',[finish('aborted',{code:'ABORTED'})]],
  ]){
    const ctx=fixture({reply:()=>events})
    assert.deepEqual(await run(ctx),{error:expected})
    assert.deepEqual(ctx.requests.map(r=>r.maxTokens),[16384])
  }
})

test('Draft failures use stable adapter and middleware facts, never raw messages or retry guesses',async()=>{
  for(const [expected,failure] of [
    ['MODEL_TIMEOUT',{code:'TIMEOUT'}],['MODEL_TIMEOUT',{status:504}],
    ['MODEL_TIMEOUT',{code:'HTTP_408'}],['MODEL_TIMEOUT',{code:'ETIMEDOUT'}],
    ['MODEL_AUTH',{code:'AUTH'}],['MODEL_AUTH',{status:401}],['MODEL_AUTH',{code:'HTTP_403'}],
    ['MODEL_AUTH',{code:'ACCOUNT_TOKEN_INVALID'}],['MODEL_AUTH',{code:'ACCOUNT_SIGN_IN_REQUIRED'}],
    ['MODEL_AUTH',{code:'MISSING_CREDENTIAL'}],['MODEL_AUTH',{code:'INVALID_CREDENTIAL'}],
    ['MODEL_QUOTA',{code:'ACCOUNT_QUOTA'}],['MODEL_QUOTA',{code:'QUOTA',status:429}],
    ['MODEL_QUOTA',{status:402}],['MODEL_QUOTA',{code:'HTTP_402'}],
    ['MODEL',{code:'RATE_LIMIT',status:429}],['MODEL',{code:'TRANSPORT'}],['MODEL',{code:'UNKNOWN'}],
  ]){
    const unsafe={...failure,message:'private HTTP 402 timeout',requestId:'do not expose'}
    for(const reply of [
      ()=>[delta('partial'),finish('error',unsafe)],
      ()=>{throw Object.assign(new Error(unsafe.message),{failure:unsafe})},
      ()=>{throw Object.assign(new Error(unsafe.message),unsafe)},
    ]){
      const ctx=fixture({reply})
      assert.deepEqual(await run(ctx),{error:expected})
      assert.equal(ctx.requests.length,1)
    }
  }
  const timed=fixture({reply:()=>{throw new DOMException('private','TimeoutError')}})
  assert.deepEqual(await run(timed),{error:'MODEL_TIMEOUT'})
  const stopped=fixture()
  assert.deepEqual(await handleFill(stopped,'project','generate',input,AbortSignal.abort()),{error:'TIMEOUT'})
  assert.equal(stopped.requests.length,0)
})

test('Review failures retain the first draft, review diagnostics and original token ceilings',async()=>{
  const first={...model,rows:model.rows.map(row=>({...row,body:'按要求完善功能。'.repeat(12)}))}
  for(const [issue,events] of [
    ['limit',[finish('max-tokens')]],['empty',[finish('stop')]],
    ['model',[finish('error',{code:'ACCOUNT_QUOTA'})]],
  ]){
    const ctx=fixture({reply:n=>n===1?[delta(JSON.stringify(first)),finish('stop')]:events})
    const result=await run(ctx,{notice:'合同要求 D12:E13',refs:['参考.xlsx'],refVersions:{'参考.xlsx':'v1'}})
    assert.equal(result.verification,'first-only')
    assert.equal(result.verificationIssue,issue)
    assert.equal(result.rows[0].body,first.rows[0].body)
    assert.deepEqual(ctx.requests.map(r=>r.maxTokens),[16384,32768])
  }
})

test('Only a high-effort Flash contract gets the review-sized draft ceiling without replay or changing selection',async()=>{
  for(const [name,effort,notice,limit] of [
    ['deepseek-flash','high','请填写服务清单',32768],['deepseek-flash','high','请填写',16384],
    ['deepseek-flash','low','请填写服务清单',16384],['other','high','请填写服务清单',16384],
  ]) {
    const route={model:name,reasoningEffort:effort}
    const ctx=fixture({route,finish:'max-tokens'})
    const result=await run(ctx,{notice:notice+' D12:E13'})
    assert.deepEqual(result,{error:'MODEL_LIMIT'})
    assert.equal(ctx.requests.length,1)
    const [request]=ctx.requests
    assert.equal(request.maxTokens,limit)
    assert.equal(request.model,name)
    assert.equal(request.reasoningEffort,effort)
  }
})
test('A long Flash draft keeps its valid rows when the optional review has no time left',async()=>{
  const first={...model,rows:model.rows.map(r=>({...r,body:'按要求完善功能。'.repeat(12)}))}
  const now=Date.now
  try {
    const ctx=fixture({route:{model:'deepseek-flash',reasoningEffort:'high'},reply:()=>{
      Date.now=()=>now()+221000
      return [delta(JSON.stringify(first)),finish('stop')]
    }})
    const result=await run(ctx,{notice:'合同要求 D12:E13',refs:['参考.xlsx'],refVersions:{'参考.xlsx':'v1'}})
    assert.equal(ctx.requests.length,1)
    assert.equal(result.verification,'first-only')
    assert.equal(result.rows.length,2)
    assert(result.rows.every(row=>row.done===false))
  } finally {Date.now=now}
})
