import {test} from 'node:test'
import assert from 'node:assert/strict'
import X from 'xlsx-populate'
import { handleFill } from '../src/fill.ts'
import {thresholdWarnings,proofreading} from '../src/fill-proof.ts'
test('Strict, inclusive and conflicting source thresholds stay distinct',()=>{
  for(const [x,y] of [['5%以内','低于5%'],['大于9.5%','9.5%以上'],['大于10%','小于10%'],['20%以上','大于20%或不低于20%']])
    assert.equal(thresholdWarnings(x,y).length,1)
  for(const [x,y] of [['5%以内','不超过5%'],['>9.5%','高于9.5%'],['≥10%','10%以上']])
    assert.equal(thresholdWarnings(x,y).length,0)
})
test('No broad retry on unrelated tasks, missing sources or explicit length rules',()=>{
  const rows=[{id:4,title:'排队',body:'明确'.repeat(42),group:'标准',ref:'[S1]'}]
  const refs=[{id:'S1',name:'说明',content:'排队的人数说明'}]
  for(const [n,r,src] of [['一般问题','',refs],['合同','不超过120字',refs],['合同','',[]]])
    assert.equal(proofreading(rows,src,n,r,false),undefined)
  assert.equal(proofreading(rows,refs,'委托开发合同','',false).checks[0].length,84)
})
const workbook=await X.fromBlankAsync()
const s=workbook.sheet(0).name('清单')
s.range('A1:C2').value([['模块','功能名称','功能描述'],['排队','XX','XXX']])
const form=await workbook.outputAsync()
s.cell('C2').value('考核指标为漏检率小于5%，形成检测原型系统')
const ref=await workbook.outputAsync()
async function simulate(invalid=false) {
  let count=0
  const calls=[]
  const ctx={fs:{resolve:async n=>({targetKey:n}),lstat:async()=>({type:'file',version:'v'}),
    contains:()=>true,readBytes:async n=>n.targetKey==='原始.xlsx'?form:ref},
    get:k=>k==='agentDefaultModel'?{currentSelection(){count++;return {provider:'test',model:'test'}}}:{async *stream(request){
      calls.push(request)
      const second=calls.length===2
      if(second&&invalid==='unchanged'){
        yield {type:'text-delta',text:'{"rows":[]}'}
        yield {type:'finish',reason:{kind:'stop'}}
        return
      }
      yield {type:'text-delta',text:JSON.stringify({headerRow:1,columns:{group:'A',title:'B',body:'C'},
        rows:[{id:invalid&&second?46:2,title:'检测',body:second?'漏检率目标小于5%':'漏检率目标5%以内',ref:'[S1] 说明'}]})}
      yield {type:'finish',reason:{kind:'stop'}}
    }}}
  const result=await handleFill(ctx,'project','generate',{form:'原始.xlsx',formVersion:'v',refs:['说明.xlsx'],
    refVersions:{'说明.xlsx':'v'},requirement:'B2:C2',notice:'合同要求',sheet:'清单'},new AbortController().signal)
  assert.equal(count,1)
  assert.equal(calls.length,2)
  assert.equal(calls[1].tools,undefined)
  const payloads=calls.map(c=>JSON.parse(c.messages[0].content[0].text))
  assert.deepEqual(payloads[0].references,payloads[1].references)
  assert.ok(payloads[1].firstDraft[0].check.length)
  return result
}
test('Recheck uses the same model and evidence, never marks a row as confirmed',async()=>{
  const result=await simulate()
  assert.equal(result.verification,'second-read')
  assert.equal(result.rows[0].body,'漏检率目标小于5%')
  assert.equal(result.rows[0].done,false)
})
test('Invalid recheck retains original draft with a warning',async()=>{
  const result=await simulate(true)
  assert.equal(result.verification,'first-only')
  assert.match(result.rows[0].reason,/临界值/u)
})
test('Citations can combine verified source numbers without confusing incidental prose for sources',async()=>{
  const {normalizeRefs}=await import('../src/fill-proof.ts')
  assert.equal(normalizeRefs('【s1、S2】 服务目标'),'[S1][S2] 服务目标')
  assert.equal(normalizeRefs('[S1, S3] 条目 [S9]'),'[S1][S3] 条目 [S9]')
  assert.equal(normalizeRefs('产品 S2 版本'),'产品 S2 版本')
  assert.equal((await simulate(true)).verificationIssue,'range')
})

test('A no-change review preserves every first-draft row and the local threshold warning',async()=>{
  const result=await simulate('unchanged')
  assert.equal(result.verification,'second-read')
  assert.equal(result.rows[0].body,'漏检率目标5%以内')
  assert.equal(result.rows[0].done,false)
  assert.match(result.rows[0].reason,/临界值/u)
})
