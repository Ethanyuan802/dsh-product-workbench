import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {reviewContent} from '../src/quality.ts'
import {reviewScenarios} from '../src/quality-scenarios.ts'
import {loadPresentationCatalog} from '../src/presentation-catalog.ts'

const templateId='product-launch-plan'
const release={
  title:'合成核验',function_rollout:'试点用户，12月',function_capabilities:'测试通过，测试报告 TR-21',
  readiness_summary:'物料审核通过',readiness_assets_r1c4:'通过',readiness_assets_r1c6:'AR-12',decision_request:'已具备放行条件',
}
const check=patch=>reviewContent('template',{templateId,fields:{...release,...patch}})
const pending={function_capabilities:'暂未执行测试',readiness_summary:'待审',readiness_assets_r1c4:'',readiness_assets_r1c6:''}
const doc=(title,text)=>reviewContent('document',{title,blocks:[{type:'paragraph',text}]})

test('P09 launch scope requires both an audience and a window',()=>{
  for(const function_rollout of ['试点用户','12月','上线时间 2026年12月16日','2026-12-16','范围待确认，12月','全国，时间待定']){
    assert.throws(()=>check({function_rollout}),/发布范围与时间/,function_rollout)
  }
  for(const function_rollout of ['试点用户，12月','2027-01-02 面向北京分公司','全国，2027年一季度','12月16日全国上线','下周一 向甲组开放']){
    assert.deepEqual(check({function_rollout}),[],function_rollout)
  }
})

test('P09 business rules, separate restrictions, and questions do not replace evidence',()=>{
  for(const decision_request of ['三项规则已定，具备放行条件。','可以上线，但不得扩大到全国。','已获准正式发布。非试点地区不得开通。','建议放行','建议立即上线','不得扩大范围，可以上线。']){
    assert.throws(()=>check({...pending,decision_request}),/无法判断.*测试结论与报告.*物料审核意见和记录/,decision_request)
  }
  for(const decision_request of ['提请讨论','是否具备放行条件？','不具备放行条件','未获批准上线','若测试和审核通过，可以上线。','测试通过后，可以上线。','请确认是否可以上线。','三项规则已定，测试通过后可以上线。','请批准发布','待审核后再决定是否放行','暂不建议放行']){
    assert.match(check({...pending,decision_request}).join(' '),/无法判断.*测试结论与报告.*物料审核意见和记录/,decision_request)
  }
  assert.throws(()=>check({function_capabilities:'测试通过，测试报告 TR-21。最新一轮失败。'}),/测试结论与报告/)
})

test('P09 a failed review or an unrelated file cannot support the release step or deck',()=>{
  const item={id:'T',expected:'成功'}
  const run=record=>reviewScenarios({kind:'acceptance',stage:'release',checks:[item],
    records:[{id:'T',observed:'成功',environment:'测试环境',ref:'TR-1'}],gates:{范围:'决议-1',测试:'TR-1',物料审核:record}})
  for(const value of ['产品需求说明.docx','PRD-21','TR-21','审批-21，审核不通过','AR-12 已作废','审核报告.pdf 已驳回','审批-21 未通过','AR-21 待审']){
    assert.throws(()=>check({readiness_assets_r1c6:value}),/物料审核意见和记录/,value)
    const result=run(value)
    assert.deepEqual(result.gaps,['物料审核'],value)
    assert.match(result.decision,/无法判断是否具备放行条件/)
  }
  for(const value of ['AR-12','物料审核报告.pdf','审批-21','https://example.org/review/12','审核记录第1页','评审单-101']){
    assert.deepEqual(check({readiness_assets_r1c6:value}),[],value)
    assert.deepEqual(run(value).gaps,[],value)
  }
})

test('P09 full and discussion preserve the explicit decision and return both gaps',async()=>{
  const catalog=await loadPresentationCatalog(fileURLToPath(new URL('../assets',import.meta.url)),20971520)
  for(const mode of ['full','discussion']){
    const decision_request='三项规则已定。缺测试报告和物料审核记录，无法判断是否具备放行条件。'
    const {slots}=await catalog.prepare(templateId,{...release,...pending,decision_request},mode)
    const notes=reviewContent('template',{templateId,slots})
    assert.match(notes.join(' '),/无法判断.*测试结论与报告.*物料审核意见和记录/)
    assert.equal(slots[6].decision_request,decision_request)
  }
})

test('P02 draft and plan flag ambiguous result deletion while retaining quoted conflicts and explicit boundaries',()=>{
  for(const value of ['回收结果，留存期未定。','停用后回收容器与结果。','停用后回收处理结果。']){
    assert.throws(()=>doc('个人周报',value),/冲突/,value)
    assert.throws(()=>reviewContent('workbook',{templateId:'pm-release-plan-v1',tables:{releaseRows:[{item:value}]}}),/冲突/,value)
  }
  for(const value of ['回收容器，结果保留期限待定。','“回收结果”与留存要求冲突。','停用后不回收结果。','保留7天，到期后回收结果。','核对回收结果。']){
    assert.deepEqual(doc('个人周报',value),[],value)
  }
})

test('P11 rejection alone must not hide a missing correction and resubmission path',()=>{
  for(const value of ['复核通过后发布。驳回。','复核通过后发布。未通过则退回修改。','复核未通过时退回补正重提，不发布。']){
    assert.match(doc('产品需求 PRD',value).join(' '),/补正重提.*处理人未知.*待确认/,value)
  }
  assert.deepEqual(doc('产品需求 PRD','未复核不可发布。复核通过后发布，驳回后补正并重新提交。处理人和权限待确认。'),[])
  assert.deepEqual(doc('产品需求 PRD','资料上传后核对文件格式。'),[])
})
