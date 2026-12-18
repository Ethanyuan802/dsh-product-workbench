import test from 'node:test'
import assert from 'node:assert/strict'
import {growthChecks} from '../src/growth.ts'
const run=(...docs)=>growthChecks(docs.map(content=>({content})))
const total='2025年1-9月，营业总收入1亿元，同比增长16%。'
const a='甲区域1至9月实现收入6,000万元，同比增长20%；'
const b='乙区域1-9月收入4,000万元，同比下降20%。'
const doc=total+a+b

test('Invert individual growth rates; normalize mixed yuan units and signs; do not copy subjects',()=>{
  const hints=run(doc)
  assert.equal(hints.length,1)
  assert.match(hints[0],/约为0.0%.*16%.*基数及合并范围.*保留原数/u)
  assert.doesNotMatch(hints[0],/甲区域|乙区域|万元/u)
  assert.deepEqual(run(doc,doc),hints)
  assert.deepEqual(run(total+a+b.replace('下降20%','-20%')),hints)
})

test('Accept a local breakdown heading, source locations, rounding and multiple pieces',()=>{
  const rows=['[段1] 2025年上半年营业收入为900.1万元，同比上升3%。','[段2] 按业务拆分来看：',
    '[段3] 甲业务：收入300万元，同比增长20%；乙业务：收入300万元，同比大幅上涨20%。',
    '[段4] 3. 丙业务：收入300万元，同比增幅20%。']
  assert.match(run(rows.join('\n'))[0],/3项同比倒推总体约为20.0%/u)
  assert.deepEqual(run(rows.join('\n').replace('同比上升3%','同比上升20%')),[])
})

test('Disallow subsets, duplicate categories, one segment, ambiguous rates and cross-file joins',()=>{
  for(const s of [total+a,total+a+a+b,total+a+b.replace('乙区域','甲区域'),doc+'丙区域收入500万元，同比增加15%。',
    doc.replace('下降20%','下降20个百分点'),doc.replace('下降20%','下降-20%'),doc.replace('下降20%','下降100%'),
    doc.replace('4,000万元','4,000元'),doc.replace('4,000万元','4,000万美元'),
    doc.replace('4,000万元','3,200万元'),doc.replace('营业总收入','营业收入')])assert.deepEqual(run(s),[],s)
  assert.deepEqual(run(total,a+b),[])
})

test('Reject mismatched periods, inconsistent scopes, unrelated measures and projections',()=>{
  for(const part of [b.replace('1-9月','1-8月'),b.replace('1-9月','2024年1-9月'),b.replace('收入','利润'),
    b.replace('同比','订单数同比'),b.replace('收入','不含税收入'),b.replace('收入','预计收入'),b.replace('收入','调整口径收入')]){
    assert.deepEqual(run(total+a+part),[],part)
  }
})

test('Allow display rounding, avoid overclaiming highly imprecise rates and cap input',()=>{
  for(const rate of ['0%','0.5%','1%'])assert.deepEqual(run(doc.replace('16%',rate)),[])
  assert.deepEqual(run('总收入10万元，同比增长5%。甲收入5万元，同比增长10%；乙收入5万元，同比增长10%。'),[])
  assert.deepEqual(run('x'.repeat(500000)+doc),[])
})

test('Read adjacent clauses after a percentage, ignore any other file or trailing unrelated text',()=>{
  const paragraph='营业收入1000万元，同比增长10%，其中甲产品600万元，同比增长20%，乙产品400万元，同比下降20%。'
  assert.match(run(paragraph)[0],/总体约为0.0%/u)
  assert.deepEqual(run(paragraph.replace('乙产品','乙产品上年同期')),[])
  assert.deepEqual(run(paragraph.replace('乙产品','乙产品回款')),[])
})
