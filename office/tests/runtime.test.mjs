import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import X from 'xlsx-populate'
import {workbookTask} from '../src/workbook-task.ts'
import {runOffice,readReceipt,outputFilename} from '../src/runtime.ts'
const assets=fileURLToPath(new URL('../assets',import.meta.url))
const config={assetRoot:assets,python:process.execPath,timeoutMs:10000,graceMs:100,maxPayloadBytes:1048576,maxFileBytes:1048576}
test('M26 M32 distinct errors, valid and reserved output names',()=>{
  for(const [code,pattern] of [['SHAPE_NOT_FOUND',/对象/],['OUTPUT_LIMIT',/大小/],['OUTPUT_EXISTS',/同名/]]){
    const error=readReceipt(JSON.stringify({ok:false,code,operation:2})).error
    assert.match(error.message,pattern)
    assert.match(error.message,/第2项/)
  }
  for(const name of ['NUL','aux.docx','com1.备份.docx','Lpt².docx','con .docx','../a.docx','file.','a:b']) assert.throws(()=>outputFilename(name,'.docx'))
  assert.equal(outputFilename('中文（2）','.docx'),'中文（2）.docx')
})
test('M27 recover only matching precommit bytes after an interrupted receipt',async()=>{
  const bytes=Buffer.from('stream digest test')
  const prepared=createHash('sha256').update(bytes).digest('hex')
  const exec={signal:new AbortController().signal,agent:{session:{}}}
  async function run({hash=prepared,fail=false,exists=true,prior=false}={}) {
    let written=prior
    const ctx={workingDirectory:{ensure:async()=>assets},sandboxPolicy:{resolve:()=>({mode:'danger-full-access'})},
      fs:{resolve:x=>x,contains:()=>true,lstat:()=>written?{type:'file'}:undefined,readBytes:()=>bytes,processPath:x=>x},
      subprocess:{spawn(){written=exists;return {done:fail?Promise.reject(new Error('stream interrupted')):Promise.resolve({exitCode:2}),
      terminate(){},waitForExit(){},collected:{stdout:{readFrom:()=>({text:JSON.stringify({prepared:hash})+'\n{"ok":',lossy:true})}}}}}}
    return runOffice(ctx,config,exec,'修订版.docx',{sourceName:'原版.docx'})
  }
  for(const fail of [false,true]){
    const receipt=await run({fail})
    assert.match(receipt.summary.join(' '),/原版.*找回/)
    assert.equal(receipt.size,bytes.length)
  }
  await assert.rejects(run({hash:'0'.repeat(64)}),/不同/)
  await assert.rejects(run({hash:''}),/核对/)
  await assert.rejects(run({exists:false}),/未保存/)
  await assert.rejects(run({prior:true}),/同名/)
})
test('M28 terminate load, batch edit and serialization, timeout and successful reuse',async()=>{
  const book=await X.fromBlankAsync()
  book.sheet(0).name('清单').cell('A1').value('事项')
  const input=await book.outputAsync()
  const edits=[{type:'xlsx.fillRows',sheet:'清单',rows:Array.from({length:8000},(_,i)=>({事项:'事项'+i}))}]
  const request={kind:'edit',input,edits}
  for(const expected of ['open','edit','serialize']){
    const controller=new AbortController()
    let stoppedAt
    await assert.rejects(workbookTask(request,controller.signal,20000,stage=>{
      if(stage===expected){stoppedAt=Date.now();controller.abort()}
    }),{name:'AbortError'})
    assert.ok(Date.now()-stoppedAt<2000)
  }
  const signal=new AbortController().signal
  await assert.rejects(workbookTask(request,signal,1),/超时/)
  await assert.rejects(workbookTask({kind:'create',spec:{}},signal,1),/超时/)
  const result=await workbookTask({...request,edits:[{type:'xlsx.setCells',sheet:'清单',cells:{A2:'完成'}}]},signal,10000)
  assert.equal((await X.fromDataAsync(result.buffer)).sheet(0).cell('A2').value(),'完成')
  assert.equal((await X.fromDataAsync(input)).sheet(0).cell('A2').value(),undefined)
})

// RC5 supplies SDK peers via its host loader. Worker threads only see runtime dependencies.
test('Excel worker can load and edit without host SDK resolution',async t=>{
  const fs=await import('node:fs/promises')
  const {tmpdir}=await import('node:os')
  const {join}=await import('node:path')
  const {Worker}=await import('node:worker_threads')
  const dir=await fs.mkdtemp(join(tmpdir(),'workbench-worker-'))
  t.after(()=>fs.rm(dir,{recursive:true,force:true}))
  await fs.cp(fileURLToPath(new URL('../lib',import.meta.url)),join(dir,'lib'),{recursive:true})
  await fs.writeFile(join(dir,'package.json'),'{"type":"module"}')
  await fs.mkdir(join(dir,'node_modules'))
  const pkg=JSON.parse(await fs.readFile(new URL('../../package.json',import.meta.url),'utf8'))
  const {createRequire}=await import('node:module')
  const require=createRequire(import.meta.url)
  for(const dep of Object.keys(pkg.dependencies)){
    const {dirname}=await import('node:path')
    let root=dirname(require.resolve(dep))
    while(!await fs.stat(join(root,'package.json')).catch(()=>null)){
      if(dirname(root)===root)throw Error(dep)
      root=dirname(root)
    }
    await fs.mkdir(dirname(join(dir,'node_modules',dep)),{recursive:true})
    await fs.symlink(root,join(dir,'node_modules',dep),'junction')
  }
  const x=await X.fromBlankAsync()
  x.sheet(0).name('计划').cell('A1').value('原稿')
  const worker=new Worker(join(dir,'lib','workbook-worker.js'),{env:{},execArgv:[],workerData:{
    kind:'edit',input:await x.outputAsync(),edits:[{type:'xlsx.setCells',sheet:'计划',cells:{A1:'改稿'}}]}})
  t.after(()=>worker.terminate())
  const result=await new Promise((resolve,reject)=>{
    worker.on('message',m=>{if(!m.stage)m.result?resolve(m.result):reject(Error(m.message))})
    worker.once('error',reject)
    worker.once('exit',code=>reject(Error('worker exited '+code)))
  })
  const after=await X.fromDataAsync(Buffer.from(result.buffer))
  assert.equal(after.sheet(0).cell('A1').value(),'改稿')
})
