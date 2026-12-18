import test from 'node:test'
import assert from 'node:assert/strict'
import {milestoneScope} from '../src/milestone-scope.ts'

const t=(text,id=31)=>({id,text,field:'deck.slides.2.body'})
const row='[正文提取行 35] 1\t改造仓储系统。核验库存，追溯批次，完善入库流程。\tQ1 完成库存核验。；Q2 完成入库流程改造。\t运营部'
const doc=content=>({content,path:'/Users/private.docx'})
test('Only the matching quarter and candidate words are surfaced, with original ids and no mutation',()=>{
 const targets=[t('第一季度完成库存核验和批次追溯，Q2完成入库流程改造。')]
 const docs=[doc(row)],before=structuredClone({targets,docs})
 const checks=milestoneScope(targets,docs)
 assert.deepEqual({targets,docs},before)
 assert.equal(checks.length,1)
 assert.equal(checks[0].id,31)
 assert.deepEqual(checks[0].未标时点用词,['批次','追溯'])
 assert.equal(checks[0].季度原句,'Q1 完成库存核验。')
 assert.doesNotMatch(JSON.stringify(checks),/运营部|private|入库|仓储/u)
})
test('Recognizes one extra two-character action even when the surrounding phrase is reordered',()=>{
 const docs=[doc('[正文提取行 1] 年度工作\t部门\t季度节点\n[正文提取行 2] 入库后归档。\t运营部\t第二季度完成入库。')]
 assert.deepEqual(milestoneScope([t('Q2完成入库归档')],docs)[0].未标时点用词,['归档'])
})
test('Faithful wording, unrelated rows, unassigned time and missing inputs give no signal',()=>{
 const docs=[doc(row)]
 for(const text of ['Q1 完成库存核验。','Q2完成入库流程改造','年度开展批次追溯','Q3开展批次追溯','Q1完善用户注册']){
   assert.deepEqual(milestoneScope([t(text)],docs),[])
 }
 for(const content of ['',row.replaceAll('\t','\n'),row.replace('核验库存','3月核验库存')]){
   assert.deepEqual(milestoneScope([t('Q1核验库存并追溯批次')],[doc(content)]),[])
 }
})
test('Sensitive material does not reappear in hints. Duplicates and long requests are bounded',()=>{
 const target=t('Q1完成库存核验和批次追溯')
 for(const secret of ['电话13800000000','/Users/x/test','abc@example.com','API_KEY=abc','负责人因病请假']){
  assert.deepEqual(milestoneScope([target],[doc(row+secret)]),[])
  assert.deepEqual(milestoneScope([t(target.text+secret)],[doc(row)]),[])
 }
 const hints=milestoneScope(Array.from({length:100},(_,i)=>t(target.text,i)),[doc(row),doc(row)])
 assert.equal(hints.length,4)
 assert.equal(new Set(hints.map(h=>h.id)).size,4)
 assert.ok(JSON.stringify(hints).length<850)
})

test('A new sentence in the same cell does not inherit the preceding milestone date',()=>{
 const docs=[doc('[正文提取行 9] 2\t系统改造\tQ2 交付样机。按合同完成耐久检测。；Q3 组织推广。')]
 const hints=milestoneScope([t('Q2交付样机并完成耐久检测')],docs)
 assert.equal(hints[0].季度原句,'Q2 交付样机。')
 assert.ok(hints[0].未标时点用词.includes('耐久'))
 assert.deepEqual(milestoneScope([t('Q2交付样机，Q3组织推广')],docs),[])
})

test('a standalone quarter in a table row is checked against the other cells in the same row',()=>{
 const docs=[doc('[正文提取行 9] 2\t系统改造\tQ2 交付样机。按合同完成耐久检测。；Q3 组织推广。')]
 const cells=['Q2','按合同验证耐久检测'].map((text,i)=>({text,id:i+1,field:'deck.slides.3.rows.0.'+i}))
 assert.equal(milestoneScope(cells,docs)[0].id,1)
 cells[1].field='deck.slides.3.rows.1.1'
 assert.deepEqual(milestoneScope(cells,docs),[])
})
