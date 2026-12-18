import test from 'node:test'
import assert from 'node:assert/strict'
import {reviewScenarios,scenarioInstructions} from '../src/quality-scenarios.ts'
import {registerQualityTools} from '../src/quality-files.ts'

const who={owner:'甲',period:'2026-W51'}
const capacity={...who,available:5}
const item=(id,status,days,more={})=>({...who,id,status,days,...more})
const old=item('A','committed',4)
const added=item('N','new',3)
const run=(items,capacities=[capacity])=>reviewScenarios({kind:'capacity',capacities,items})

test('capacity: 5 available, 4 committed, 3 new leaves a 2-day gap without changing the plan',async()=>{
  const tools={}
  registerQualityTools({tools:{register:t=>tools[t.name]=t}},{maxPayloadBytes:1024})
  const spec={kind:'capacity',capacities:[capacity],items:[old,added,item('C','candidate',7)]}
  const before=structuredClone(spec)
  const result=await tools.office_review_scenarios.execute({spec})
  assert.match(scenarioInstructions,/capacity.*dependsOn/)
  assert.deepEqual(spec,before)
  const [g]=result.groups
  assert.deepEqual([g.available,g.committed,g.added,g.candidate,g.baselineGap,g.gap],[5,4,3,7,0,2])
  assert.deepEqual(g.affected,['A','N'])
  assert.deepEqual(g.options.map(o=>[o.action,o.days]),[['延后一项',4],['缩减范围',2],['申请支援',2]])
  assert.equal(g.options[0].id,'A')
  assert.ok(g.options.every(o=>o.cost))
  assert.match(result.scope,/未改原计划/)
})

test('capacity: missing capacity and estimates remain unknown, zero is explicit',()=>{
  for(const capacities of [[],[who],[{...who,available:null}]]){
    const {groups:[g],decision}=run([old,added],capacities)
    assert.equal(g.gap,null)
    assert.equal(g.decisionBy,null)
    assert.equal(g.available,null)
    assert.deepEqual(g.options,[])
    assert.match(decision,/缺依据/)
  }
  const g=run([old,item('N','new')]).groups[0]
  assert.equal(g.added,null)
  assert.equal(g.gap,null)
  assert.equal(run([old,item('C','candidate')]).groups[0].gap,0)
  const zero=run([old,added],[{...who,available:0}]).groups[0]
  assert.deepEqual([zero.baselineGap,zero.gap,zero.options[0].remainingGap,zero.options[1].remainingGap],[4,7,3,4])
})

test('capacity: no pooling across owners or periods, multi-parent chains propagate and respect supplied deadlines',()=>{
  const other={...who,owner:'乙'},later={...who,period:'2026-W52'}
  const result=run([old,{...added,decisionBy:'2026-12-16'},item('P','committed',1,other),
    item('D','committed',2,{...other,dependsOn:['P','A','A'],decisionBy:'2026-12-15'}),
    item('E','committed',0.5,{...later,dependsOn:['D']})],[capacity,{...other,available:7},{...later,available:1}])
  assert.deepEqual(result.groups.map(g=>g.gap),[2,0,0])
  assert.deepEqual(result.groups[0].affected,['A','N','D','E'])
  assert.deepEqual(result.groups[0].options[0].downstream,['D','E'])
  assert.equal(result.groups[0].decisionBy,'2026-12-15')
  assert.deepEqual(result.dependencies.links[0].dependsOn,['P','A'])
  assert.deepEqual(result.dependencies.blocked,[])
})

test('capacity: cycle, missing and candidate predecessors stay visible even with spare capacity',()=>{
  const plan=[item('A','committed',1,{dependsOn:['B','X']}),item('B','committed',1,{dependsOn:['C']}),
    item('C','committed',1,{dependsOn:['A']}),item('D','candidate',1),item('E','new',1,{dependsOn:['B','D']})]
  const {groups:[g],dependencies:d,decision}=run(plan)
  assert.deepEqual(d.cycles,[['A','B','C','A']])
  assert.deepEqual(d.missing,[{id:'A',requires:'X'}])
  assert.deepEqual(d.pending,[{id:'E',requires:'D'}])
  assert.deepEqual(new Set(d.blocked),new Set(['A','B','C','E']))
  assert.deepEqual([g.committed,g.gap],[3,0])
  assert.match(decision,/复核依赖/)
  assert.deepEqual(run([{...old,dependsOn:['A']}]).dependencies.cycles,[['A','A']])
})

test('capacity: do not propose moving the prerequisite of the insertion when another item can move',()=>{
  const {groups:[g]}=run([old,item('B','committed',1),{...added,dependsOn:['A']}])
  assert.equal(g.options[0].id,'B')
  assert.equal(g.options[0].remainingGap,2)
  assert.equal(run([item('A','committed',0.1),item('B','new',0.2)],[{...who,available:0.3}]).groups[0].gap,0)
})

test('capacity: reject duplicate keys, malformed days, status, predecessors and invalid dates',()=>{
  assert.throws(()=>run([old,old]),/唯一编号/)
  assert.throws(()=>run([old],[capacity,capacity]),/只能填一次/)
  for(const patch of [{days:-1},{days:'2'},{status:'approved'},{owner:''},{dependsOn:'A'},{decisionBy:'2026-02-29'}])
    assert.throws(()=>run([{...old,...patch}]),/spec.items/)
})
