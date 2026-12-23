import assert from 'node:assert/strict'
import test from 'node:test'
import { fillGuidance, inspectDraft } from '../src/fill-quality.ts'

const row={title:'申请进度查询',body:'申请人可按申请时间和当前状态筛选本人提交的记录，查看各环节的办理时间、处理意见和当前进度，并导出查询结果。',ref:'功能清单第六项'}
const check=(body,source,english=false)=>inspectDraft({...row,body},source,english)

test('Generation guidance covers contract grouping, evidence, scope and planned work',()=>{
  for(const term of ['分组','合同','功能名称','50–80 字','量化指标','成果物','计划不能写成已完成','留空','ref','reason']) {
    assert.ok(fillGuidance.includes(term),term)
  }
})
test('A specific, supported entry needs no warning, invented precision is not required',()=>{
  assert.deepEqual(inspectDraft(row,'合同功能清单\n'+row.title+' '+row.body),[])
  assert.deepEqual(check('可查询办理进度。','本次合同要求每项不超过20字。'),[])
  assert.deepEqual(check('可查询办理进度。','填写日常事项'),[])
  for(const length of [49,50,80,81]) {
    const alerts=check('查'.repeat(length),'合同功能清单')
    assert.equal(alerts.some(s=>s.includes('50–80')),length<50 || length>80)
  }
})
test('Missing support, blank cells and repeated titles are flagged without changing the row',()=>{
  const blank=Object.freeze({...row,title:'ＸＸＸ',ref:'无'})
  assert.equal(inspectDraft(blank,'通知').length,2)
  assert.deepEqual(inspectDraft({...row,body:'  '},'通知').length,1)
  assert.match(check(row.title,'通知').join(''),/重复名称/)
  assert.match(inspectDraft(row,'').join(''),/依据/)
})
test('Numbers retain units, tolerate width, spaces and thousands separators, and exclude model citations',()=>{
  assert.deepEqual(check('支持 1,000 人，目标成功率为 ９９．５％，响应耗时 200ms。','支持1000人，目标成功率99.5 %，耗时200 ms。'),[])
  const proposal={...row,title:'进度查询（2项）',body:'提升20%，响应时间5秒。',ref:'2项，20%，5秒',reason:'目标提升20%'}
  const issues=inspectDraft(proposal,'第2行，120%，5毫秒').join('')
  for (const token of ['2项','20%','5秒']) assert.ok(issues.includes(token))
  assert.match(check('支持10人','支持110人').join(''),/10人/)
})
test('A plan, a different completed feature and testing cannot establish acceptance',()=>{
  const plan='申请进度查询计划上线，登录功能已上线。申请进度查询已通过测试。'
  assert.match(check('已上线。',plan).join(''),/计划/)
  assert.match(check('已通过验收。',plan).join(''),/验收依据/)
  assert.match(check('验收通过。','申请进度查询预计验收通过。').join(''),/验收依据/)
  assert.deepEqual(check('计划上线，尚未通过验收。',plan),[])
  assert.deepEqual(check('已完成上线。','申请进度查询已完成上线。'),[])
  assert.deepEqual(check('已通过验收。','申请进度查询验收通过。'),[])
})
test('English warnings remain readable and avoid applying Chinese character counts to English text',()=>{
  const result=check('Already delivered to 30 teams.','Delivery planned for 20 teams.',true)
  assert.match(result.join(''),/30/)
  assert.match(result.join(''),/completion/)
  assert.doesNotMatch(result.join(''),/\p{Script=Han}/u)
  assert.deepEqual(check('View application status.','合同通知',true),[])
})
test('Completed design, demonstration, development and ongoing verification are not final results',()=>{
  const source='申请进度查询已完成设计。申请进度查询已完成演示。申请进度查询已完成研发。申请进度查询验证持续推进。'
  for (const claim of ['已完成','已上线','已交付','已完成验证','已通过测试','已验收','验收通过']) {
    assert.match(check(claim,source).join(''),/对应阶段/,claim)
  }
  for (const claim of ['已完成设计','已完成演示','已完成开发','验证持续推进']) {
    assert.deepEqual(check(claim,source),[],claim)
  }
  assert.match(check('已通过验收','申请进度查询已完成验收流程设计。').join(''),/验收/)
  assert.match(check('已上线','申请进度查询已完成上线验证。').join(''),/对应阶段/)
  assert.match(check('已交付','申请进度查询已上线。').join(''),/对应阶段/)
  assert.deepEqual(check('已上线','申请进度查询已完成上线。'),[])
})
test('Respect explicit lengths, signed quantities and conditional acceptance language',()=>{
  for (const spec of ['30字以内','30–40字']) assert.deepEqual(check('查'.repeat(30),'合同按'+spec+'编写。'),[])
  assert.match(check('温差为-5度。','温差为5度。').join(''),/-5/)
  assert.deepEqual(check('温差为−5度。','温差为-5度。'),[])
  assert.deepEqual(check('须通过验收。','验收要求。'),[])
  assert.match(check('验收通过。','申请进度查询须通过验收。').join(''),/验收依据/)
})
