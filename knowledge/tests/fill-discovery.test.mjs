import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chooseEvidence, selectedSources, virtualForm } from '../src/fill-discovery.ts'
import { moduleRange, reconcile, handleFill } from '../src/fill.ts'
import { buildReviewXlsx } from '../src/fill-export.ts'

const form={cells:new Map(Object.entries({ B2:'模块',C2:'一级功能',D2:'二级功能',E2:'描述',B3:'实验一',C3:'咨询',D3:'XXX',E3:'XXX',
  B4:'实验二',C4:'开单',D4:'XXX',E4:'XXXXX',D5:'ＸＸ',E5:'请填写',B6:'实验三',C6:'处理',D6:'XX',E6:'XX' })),
  maxCol:5,maxRow:6,hiddenRows:new Set(),hiddenColumns:new Set(),locked:new Set() }
test('module narrows a notice, never crosses into the next product, fails on mismatch',()=>{
  assert.equal(moduleRange(form,'仅填 实验二','按模块填写 D3:E6'),'D4:E5')
  assert.equal(moduleRange(form,'仅填 实验二','请填报'),'D4:E5')
  assert.throws(()=>moduleRange(form,'仅填 实验四','请填报'))
  assert.throws(()=>moduleRange(form,'仅填 实验三','D3:E5'))
  const flat={...form,cells:new Map([...form.cells].filter(([a])=>!a.startsWith('B')))}
  flat.cells.set('C2','模块')
  assert.equal(moduleRange(flat,'仅填 开单','D3:E6'),'D4:E5')
})
test('markers are prefilled but remain recoverable. Missing or placeholder output cannot be reviewed',async()=>{
  const draft={headerRow:2,columns:{group:'C',title:'D',body:'E'},rows:[
    {id:4,title:'接单',body:'受理后生成记录',ref:'通知'},{id:5,title:'XXX',body:'待填写',ref:''}]}
  const {rows}=reconcile(form,JSON.stringify(draft),'D4:E5')
  assert.deepEqual(rows.map(r=>[r.originalTitle,r.title,r.body,r.placeholderBody,r.done]),[['XXX','接单','受理后生成记录',true,false],['ＸＸ','','',true,false]])
  for(const title of ['','XX','待填写'])await assert.rejects(buildReviewXlsx({name:'test.xlsx',sheet:'表',rows:[{...rows[0],title,done:true}]}))
})
test('automated selection is topic-bound, filters sensitive files and separates the newest post-cutoff report',()=>{
  const items=['北区月报.docx','星桥月报.docx','星桥年度工作计划.docx','星桥任务书.docx','星桥回传版.xlsX','星桥绩效考核方案.pptx','星桥月报已填.docx','星桥月报.docx','星桥回传任务书.docx'].map((fileName,ms)=>({fileName,ms}))
  assert.deepEqual(chooseEvidence(items,['星桥'],5).map(i=>i.ms),[7,3,2,1])
})
test('unbound client handles and manual historical sources are rejected before any model call',async()=>{
  const id=randomUUID()
  assert.throws(()=>virtualForm('workspace','test.xlsx','ding:'+id))
  assert.throws(()=>selectedSources('workspace',{notice:'fake',formVersion:'v',discoveryId:id,autoKeys:['A']}))
  const ctx={fs:{resolve:async()=>({targetKey:'s'}),lstat:async()=>({type:'file',version:'v'}),contains:()=>true,readBytes:async()=>Buffer.alloc(1)}}
  const data={form:'test.xlsx',formVersion:'v',asOf:'2026-01-01 10:00',refs:[],notice:'通知',requirement:'',sheet:'表'}
  assert.deepEqual(await handleFill(ctx,'workspace','generate',data,new AbortController().signal),{error:'DISCOVERY'})
})
