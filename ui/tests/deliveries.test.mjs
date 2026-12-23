import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createDeliveries } from '../deliveries.js'
import { KnowledgeStore } from '../../knowledge/src/store.ts'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const name='需求稿 #1.docx'
const token=createHash('sha256').update(JSON.stringify([name,'v1'])).digest('hex')
function harness() {
  const sessionIds=Array.from({length:11},(_,i)=>'session'+i)
  const A={path:'/project/A',workspaceId:'A',sessionIds},B={path:'/project/B',workspaceId:'B',sessionIds:['b']}
  const state={items:[A,B],archivedSessionIds:[]}
  const byId=Object.fromEntries(sessionIds.map(id=>[id,{cwd:A.path,title:id}]))
  byId.b={cwd:B.path,title:'B'}
  let selected, url, calls=0
  const ok=value=>({ok:true,value})
  const api={list:async id=>ok({path:'',entries:[{name,type:'file'},{name:'旧档.xlsx',type:'file'},{name:'隐藏',type:'directory'},{name:'~$文件.docx',type:'file'}],truncated:true}),
    stat:async()=>ok({version:'v1',bytes:2}),
    readBytes:async()=>ok({version:'v2',bytes:2,offset:0,data:new Uint8Array(2)})}
  const rpc={deliveryAction:async (id,data)=>{
    calls++
    const {action}=JSON.parse(data)
    return ok(JSON.stringify(action==='smoke'?{error:'WRITE_FAILED'}:action==='summary'?{summary:'第一版'}:{receipts:id==='b'?[]:[{session:'session10',token,stamp:123}]}))
  }}
  const ctx={workspaces:{list:{getSnapshot:()=>state}},sessions:{list:{getSnapshot:()=>({byId})}},
    remote:{workspaceFiles:api,productPmKnowledge:rpc},
    sidebarRight:{mounted:{getSnapshot:()=>selected},openResource:x=>{url=x}},
    uiWorkspace:{openSession:x=>{selected=x}}}
  return {A,B,api,rpc,state,ctx,controller:createDeliveries(ctx),result:()=>({selected,url,calls})}
}
test('U19 U25 U26 filename, source among 11 sessions, version check, workspace isolation',async()=>{
  const {A,B,api,state,controller,result}=harness()
  const files=await controller.list(A)
  assert.equal(files.length,2)
  assert.equal(files.truncated,true)
  assert.equal(files[0].updatedAt,123)
  assert.equal(files[0].sessionId,'session10')
  assert.equal((await controller.list(B)).find(f=>f.name===name).sessionId,undefined)
  assert.equal(await controller.loadSummary(A,files[0]),'第一版')
  await controller.preview(A,files[0])
  assert.equal(result().selected,'session10')
  assert.ok(decodeURIComponent(result().url).endsWith('/session10/'+name))
  assert.ok(!result().url.includes('/project'))
  await assert.rejects(controller.preview(B,files[0]),/INVALID_FILE/)
  await assert.rejects(controller.download(A,files[0]),/WORKSPACE_CHANGED/)
  api.stat=async()=>({ok:true,value:{version:'v2'}})
  await assert.rejects(controller.loadSummary(A,files[0]),/WORKSPACE_CHANGED/)
  assert.equal((await controller.list(A)).find(f=>f.name===name).sessionId,undefined)
  state.items=[B]
  await assert.rejects(controller.list(A),/WORKSPACE_CHANGED/)
})
test('U05 U18 Z35 missing, disconnected, recovery, explicit self-test error and stale response',async()=>{
  const {A,B,controller,api,rpc,state,result}=harness()
  const normal=api.list
  api.list=async()=>({ok:false})
  await assert.rejects(controller.check(A),/READ_FAILED/)
  api.list=normal
  await controller.check(A)
  assert.equal(result().calls,0)
  await assert.rejects(controller.smokeTest(A),/WRITE_FAILED/)
  rpc.deliveryAction=async()=>({ok:true,value:JSON.stringify({name:'自检.docx'})})
  assert.equal(await controller.smokeTest(A),'自检.docx')
  B.sessionIds=[]
  assert.deepEqual(await controller.list(B),[])
  await assert.rejects(controller.check(B),/NO_SESSION/)
  api.list=async()=>{state.items=[B];return normal()}
  await assert.rejects(controller.list(A),/WORKSPACE_CHANGED/)
})
test('Recent receipts survive restart with no cleartext names, no cross-project matches',t=>{
  const path=mkdtempSync(join(tmpdir(),'pm-receipt-'))
  t.after(()=>rmSync(path,{recursive:true,force:true}))
  let db=new KnowledgeStore(path,20,20)
  db.recordDelivery('甲',name,'v1','session10')
  db.close()
  db=new KnowledgeStore(path,20,20)
  try {
    assert.deepEqual(db.deliveryReceipts('乙'),[])
    assert.equal(db.deliveryReceipts('甲')[0].token,token)
    assert.equal(db.deliveryReceipts('甲')[0].nameToken,createHash('sha256').update(JSON.stringify([name])).digest('hex'))
    assert.ok(!JSON.stringify(db.deliveryReceipts('甲')).includes(name))
  }finally{db.close()}
})

test('Absent version cannot silently rebind on the next stat or across a moved workspace',async()=>{
  const {A,api,controller}=harness()
  const stat=api.stat
  api.stat=async()=>({ok:false})
  const [unknown]=await controller.list(A)
  assert.equal(unknown.version,undefined)
  api.stat=stat
  await assert.rejects(controller.verify(A,unknown),/VERSION_UNKNOWN/)
  const [known]=await controller.list(A)
  await assert.rejects(controller.verify({...A,path:'/another'},known),/INVALID_FILE/)
  api.stat=async()=>({ok:true,value:{bytes:2}})
  await assert.rejects(controller.verify(A,known),/VERSION_UNKNOWN/)
})

test('Reading and summary send the selected version and reject an overwrite during host reads',async()=>{
  for(const action of ['reading','loadSummary']){
    const {A,api,rpc,controller}=harness()
    const [file]=await controller.list(A)
    rpc.deliveryAction=async(_,input)=>{
      assert.equal(JSON.parse(input).version,'v1')
      api.stat=async()=>({ok:true,value:{version:'v2'}})
      return {ok:true,value:JSON.stringify({lines:['different'],summary:'different'})}
    }
    await assert.rejects(controller[action](A,file),/WORKSPACE_CHANGED/)
  }
})

test('One-shot recovery permits the confirmed project only while the live snapshot remains unchanged',async()=>{
  const {A,B,ctx,controller}=harness()
  const base={items:[],archivedSessionIds:[]}
  let live=base
  ctx.workspaces.list.getSnapshot=()=>live
  await assert.rejects(controller.list(A),/WORKSPACE_CHANGED/)
  controller.recover(base,{items:[A],archivedSessionIds:[],recovered:true})
  await controller.check(A)
  controller.openProjectSession(A,{id:'session0',cwd:A.path})
  const [file]=await controller.list(A)
  assert.equal((await controller.verify(A,file)).version,'v1')
  await assert.rejects(controller.list(B),/WORKSPACE_CHANGED/)
  live={items:[B],archivedSessionIds:[]}
  assert.throws(()=>controller.openProjectSession(A,{id:'session0',cwd:A.path}),/WORKSPACE_CHANGED/)
  await assert.rejects(controller.list(A),/WORKSPACE_CHANGED/)
  await assert.rejects(controller.verify(A,file),/WORKSPACE_CHANGED/)
  controller.recover(base,{items:[A],recovered:true})
  await assert.rejects(controller.list(A),/WORKSPACE_CHANGED/)
})

test('Known generated and modified versions stay distinct from files with no matching receipt',async()=>{
  const {A,api,rpc,controller}=harness()
  const nameToken=createHash('sha256').update(JSON.stringify([name])).digest('hex')
  rpc.deliveryAction=async()=>({ok:true,value:JSON.stringify({receipts:[{session:'session10',token,nameToken,stamp:123}]})})
  const rows=await controller.list(A)
  assert.equal(rows.find(file=>file.name===name).origin,'generated')
  assert.equal(rows.find(file=>file.name!==name).origin,'unknown')
  api.stat=async()=>({ok:true,value:{version:'v2'}})
  const modified=(await controller.list(A)).find(file=>file.name===name)
  assert.equal(modified.origin,'modified')
  assert.equal(modified.updatedAt,undefined)
  assert.equal(modified.lastGeneratedAt,123)
  assert.equal(modified.sessionId,undefined)
})

test('A stuck file stat stops waiting on caller timeout',async()=>{
  const {A,api,controller}=harness()
  const [file]=await controller.list(A)
  const pending=Promise.withResolvers()
  api.stat=()=>pending.promise
  const abort=new AbortController()
  const result=controller.verify(A,file,abort.signal)
  abort.abort(new DOMException('timeout','TimeoutError'))
  await assert.rejects(result,/TIMEOUT/)
  pending.resolve({ok:true,value:{version:'v1'}})
})

test('a lost remote reply after confirmation is uncertain and never retried',async()=>{
  const {ctx,rpc,controller,A}=harness()
  ctx.sessions.using=(_,o,run)=>run()
  let sent=0
  rpc.fillAction=async()=>{sent++;return {ok:false,error:{code:'gateway/internal'}}}
  await assert.rejects(controller.fill('omniConfirm',{workspace:A,token:'one'},new AbortController().signal),/UNKNOWN/)
  assert.equal(sent,1)
})
