import assert from 'node:assert/strict'
import test from 'node:test'
import { reviewContent } from '../src/quality.ts'
import { materialInstructions,apply } from '../../presets/material.js'
import { materials } from '../../presets/materials.js'
const notes=(input)=>reviewContent('deck',{slides:input}).filter(s=>s.includes('汇报文风提醒'))
test('Material presets and the active session distinguish formal speech from working notes',()=>{
  for (const material of materials) {
    const text=materialInstructions(material)
    for (const cue of ['正式工作汇报','工作建议','使用前提','客户收益','不把问法','示例事实不得带入成稿'])assert.ok(text.includes(cue))
    let section
    apply({systemPrompt:{section(s){section=s}},productPmKnowledge:{isGuided:()=>false}},{materialId:material.id})
    assert.match(section.text({}),/负责部门的正式汇报口吻/)
  }
})
test('Review warns on unsupported rhetorical shortcuts in titles, tables, captions and scene slots',()=>{
  const data=[{title:'闭环已打通',body:'请领导拍板',bullets:['这个方向的胜负手']},{columns:['说明'],rows:[['本稿未提供']]}]
  const original=structuredClone(data)
  assert.equal(notes(data).length,4)
  assert.deepEqual(data,original)
  assert.ok(reviewContent('template',{slots:[{title:'先做深任务'}]}).some(x=>x.includes('汇报文风提醒')))
})
test('Keep direct quotes and scoped statements, do not apply deck rules to a technical document',()=>{
  assert.equal(notes([{title:'客户使用情况',body:'客户原话：到底能不能用？',bullets:['“先跑起来”','具备审批权限的人员可查询办理记录。']}]).length,0)
  assert.ok(!reviewContent('document',{blocks:[{text:'先跑起来'}]}).some(x=>x.includes('汇报文风提醒')))
})
test('An oral brief must not become a slogan, a source aside or an arbitrary success target',()=>{
 const data=[{title:'系统免手填',body:'规则说明（原稿示意）',rows:[['建议线：独立完成≥80%']]}]
 assert.equal(notes(data).length,3)
 assert.equal(notes([{title:'用户无需重复填写参数',body:'按已批准的试点要求，完成率应达到80%。'}]).length,0)
})
test('Planning guidance calls for a comparison when there is no agreed baseline',()=>{
 for(const item of materials){
  const s=materialInstructions(item)
  assert.ok(s.includes('不自行设定达标线') && s.includes('不以建议、拟定或示例的名义自定'))
 }
})
import {reviewReportTitles} from '../src/runtime.ts'
test('Review the paginated titles after inserted illustrations and preserve page numbers',()=>{
 const pages=['产品进展','客户端登录界面示意','先做单任务可用，再验证团队可复制','三项任务先算清少做什么、还要核对什么']
 const hits=reviewReportTitles(pages)
 assert.equal(hits.length,3)
 for(const [i,s] of hits.entries())assert.ok(s.includes('第'+(i+2)+'页'))
})
test('Real progress, scope qualifiers and quoted interview questions are retained',()=>{
 assert.deepEqual(reviewReportTitles(['“哪些资料需要准备？”','用户可统一查看办理进度','项目计划及实施条件','客户原话：如何选择？','下一步工作安排']),[])
})
test('Replace meta commentary with a practical plan for measuring benefits',()=>{
 assert.ok(notes([{title:'试点效果',body:'当前不报收益数字。'}]).length>0)
 assert.equal(notes([{title:'试点安排',body:'拟选取同一组数据，对比两种方式的耗时与返工情况。'}]).length,0)
})
