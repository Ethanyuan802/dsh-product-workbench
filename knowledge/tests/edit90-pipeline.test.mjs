import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import X from 'xlsx-populate'
import {createHash} from 'node:crypto'
import {handleDingTask} from '../src/ding-hub.ts'
const hash=b=>createHash('sha256').update(b).digest('hex')
const fail=()=>assert.fail('unexpected model')
async function demo(t) {
 const dir=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'pm-edit-')))
 t.after(()=>fs.rm(dir,{recursive:true,force:true}))
 const book=await X.fromBlankAsync()
 for(const sheet of [book.sheet(0).name('项目一'),book.addSheet('项目二')]){
  sheet.range('A1:C2').value([['产品','进展','说明'],['测试产品','联调中','保持原样']])
  sheet.cell('D2').formula('5+7')
 }
 const data=await book.outputAsync(),form='进展.xlsx',source=path.join(dir,form)
 await fs.writeFile(source,data)
 const ctx={fs:{
  processPath:p=>p.path,resolve:async(name,o)=>({path:path.resolve(o.cwd||dir,name),targetKey:name}),
  contains:(root,item)=>path.dirname(item.path)===root.path,
  readBytes:p=>fs.readFile(p.path),
  lstat:async(name,o)=>{const file=path.resolve(o.cwd,name);return {type:(await fs.lstat(file)).isFile()?'file':'symlink',version:hash(await fs.readFile(file))}}
 }}
 const input={kind:'excel',sheet:'项目二',form,formVersion:hash(data)}
 const call=(extra,g=fail)=>handleDingTask(ctx,dir,'omniEdit',{...input,...extra},new AbortController().signal,g)
 return {dir,source,call,data}
}

test('an exact update on the selected sheet creates a full copy; supplementing that copy retains manual changes',async t=>{
 const {dir,source,call,data}=await demo(t)
 const first=await call({instruction:'把B2改为待验收；把“不存在的位置”改为不可用'})
 assert.equal(first.unresolved.length,1)
 assert.equal(first.changes.length,1)
 assert.equal(first.changes[0].status,'done')
 const output=path.join(dir,first.name)
 const b=await X.fromFileAsync(output)
 assert.equal(b.sheet(1).cell('B2').value(),'待验收')
 assert.equal(b.sheet(0).cell('B2').value(),'联调中')
 b.sheet(0).cell('C2').value('手工保留')
 await b.toFileAsync(output)
 const second=await call({copyToken:first.copyToken,instruction:'把C2改为已同步'})
 assert.notEqual(second.name,first.name)
 const checked=await X.fromFileAsync(path.join(dir,second.name))
 assert.equal(checked.sheet(1).cell('C2').value(),'已同步')
 assert.equal(checked.sheet(1).cell('B2').value(),'待验收')
 assert.equal(checked.sheet(0).cell('C2').value(),'手工保留')
 assert.equal(checked.sheet(1).cell('D2').formula(),'5+7')
 assert.ok((await fs.readFile(source)).equals(data))
 await assert.rejects(call({copyToken:first.copyToken,form:'别的.xlsx',instruction:'把B2改为错误'}))
})
test('do not guess among identical cells, use hidden paths, or edit a replaced file',async t=>{
 const {call,dir,source}=await demo(t)
 const r=await call({sheet:'',instruction:'把B2改为待验收'})
 assert.equal(r.changes.length,0)
 for(const form of ['../进展.xlsx','/tmp/进展.xlsx','.进展.xlsx','进展.xlsm','~$进展.xlsx'])
  await assert.rejects(call({form,instruction:'把B2改为待验收'}))
 await fs.appendFile(source,'updated')
 await assert.rejects(call({instruction:'把B2改为待验收'}))
 assert.deepEqual(await fs.readdir(dir),['进展.xlsx'])
})

test('multi-sheet edits ignore a sheet name inside a replacement, and do not depend on stale source excerpts',async t=>{
 const {call,dir,source,data}=await demo(t)
 for(const value of ['在项目二中填写','项目二!B3','工作表“项目一”']){
  const result=await call({sheet:'',instruction:'把B2改为“'+value+'”'})
  assert.equal(result.changes.length,0)
  assert.deepEqual(result.sheets,['项目一','项目二'])
 }
 const edited=await call({sheet:'',instruction:'在第二张工作表把B2改为“已核对”',
  evidenceId:'31000000-0000-4000-8000-000000000000',keys:['expired']})
 assert.equal(edited.sheet,'项目二')
 assert.equal(edited.changes.length,1)
 const copy=await X.fromFileAsync(path.join(dir,edited.name))
 assert.equal(copy.sheet(1).cell('B2').value(),'已核对')
 assert.equal(copy.sheet(0).cell('B2').value(),'联调中')
 assert.ok((await fs.readFile(source)).equals(data))
})
