import assert from 'node:assert/strict'
import test from 'node:test'
import {sourceSignals} from '../src/editor-context.ts'

const target=(id,text,field='deck.slides.1.body')=>({id,field,text})
const evidence=content=>[{content,digest:'never-include',path:'/Users/private/source.docx'}]

test('Rank title scope, quantity and direction discrepancies, preserving the inputs',()=>{
  const targets=[target(3,'门店覆盖达到38家'),target(2,'平均等待时间增长15%'),target(1,'预约服务全面开放','deck.slides.1.title')]
  const docs=evidence('[第2页] 预约服务仅在部分网点试点。平均等待时间下降15%。门店覆盖达到36家。')
  const before=structuredClone({targets,docs})
  const hints=sourceSignals(targets,docs)
  assert.deepEqual({targets,docs},before)
  assert.equal(hints[0].id,1)
  assert.equal(hints[0].原文,'预约服务仅在部分网点试点')
  assert.match(hints[0].核查,/范围.*标题/u)
  assert.match(hints.find(h=>h.id===2).核查,/方向/u)
  assert.match(hints.find(h=>h.id===3).核查,/数量/u)
  assert.deepEqual(Object.keys(hints[0]),['id','原文','核查'])
})

test('Match a short subject with a numeric anchor, distinguish change from result',()=>{
  const hints=sourceSignals([target(7,'成本下降20%')],evidence('利润增长20%。成本降至20%。'))
  assert.equal(hints.length,1)
  assert.equal(hints[0].原文,'成本降至20%')
  assert.match(hints[0].核查,/结果值/u)
})

test('No evidence, faithful text or shared digits alone yield no hint',()=>{
  const targets=[target(1,'客户续费率上升20%','headings.first')]
  assert.deepEqual(sourceSignals(targets,[]),[])
  assert.deepEqual(sourceSignals(targets,evidence('客户续费率上升２０％。')),[])
  assert.deepEqual(sourceSignals(targets,evidence('仓库损耗下降20%。')),[])
  assert.deepEqual(sourceSignals(targets,evidence('预计仓库损耗上升20%。')),[])
})

test('Do not repeat source metadata or sensitive excerpts',()=>{
  const targets=[target(8,'预约服务全部开放','fields.title')]
  for(const sensitive of ['电话13800000000','mail@example.org','/Users/example/file','D:\\user\\notes','API_KEY=abc']){
    assert.deepEqual(sourceSignals(targets,evidence('预约服务仅限内部使用，'+sensitive)),[])
  }
})

test('Limit retrieval, excerpt repetition and serialized size on long documents',()=>{
  const targets=Array.from({length:40},(_,i)=>target(i+1,'项目覆盖'+(i+10)+'家门店'))
  const first=targets.map(t=>'预计'+t.text+'，'+'「案例」'.repeat(37)).join('。')
  const hints=sourceSignals([...targets,...targets],evidence(first+'。'+'较长段落'.repeat(200000)))
  assert.ok(hints.length>0&&hints.length<=8)
  assert.equal(new Set(hints.map(h=>h.原文)).size,hints.length)
  assert.ok(JSON.stringify(hints).length<2100)
})
