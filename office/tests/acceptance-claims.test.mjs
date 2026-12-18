import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {loadPresentationCatalog} from '../src/presentation-catalog.ts'
import {reviewContent} from '../src/quality.ts'
import {reviewScenarios} from '../src/quality-scenarios.ts'
const catalog=await loadPresentationCatalog(fileURLToPath(new URL('../assets',import.meta.url)),20*1024*1024)
const templateId='rd-acceptance'
async function check(mode, proof, status, fields={}) {
  const prepared=await catalog.prepare(templateId,{title:'验证评审',date:'2026年12月1日',
    completion_tasks_r1c1:'去重',completion_tasks_r1c4:proof,completion_tasks_r1c5:status,
    completion_tasks_r2c1:'缺字段',completion_tasks_r2c5:'待验证',...fields},mode)
  return reviewContent('template',{templateId,slots:prepared.slots})
}
const badProof=['测试报告 0 份','测试报告（共0份）','测试报告第1版，尚未编写','测试报告第1版','TR-1 已作废','测试报告2份',
  '测试报告编号未填写，流程说明.docx','测试报告缺失 TR-02','TR-01 尚未执行','暂无记录，见 TR-1','联调记录为空 TR-16',
  '测试报告见流程说明.docx','无测试报告 TR-003','TR-003 未通过','TR-001 测试失败','TR-004 未验','TR-13 计划执行','TR-1 未做测试','TR-1 尚未开始','TR-2 还没跑','TR-3 未跑',
  'TR-2 尚未进行测试','TR-2 未实际执行','TR-2 尚未做','TR-2 没有执行','TR-3 未能完成','TR-5 未成功',
  'TR-2 测试中','TR-10 执行中','TR-21 已取消','TR-2 未通过验收','TR-6 测试不通过','TR-2 暂缓测试','TR-2 未获通过','TR-1 测试未完成','TR-01 未能通过']
const claims=['本项已通过','本功能已通过','验收结果：通过','验证结论为通过','结论：已验证','验收结果: 合格','已全部通过',
  '联调通过','测试结论为通过','功能验证通过','所有用例均已通过','本项已验证','本项验证成功','本项已达标',
  '本项通过','验收结论：符合预期','验收已通过','已通过（无测试凭证）','结果：PASS','Passed','本项已通过。其余未验证。']
for(const mode of ['full','discussion']){
  test('D01 '+mode+' rejects affirmative status without row evidence',async()=>{
    for(const status of claims)await assert.rejects(check(mode,'流程说明.docx',status),/completion_tasks_r1c5.*同一行/u,status)
    await assert.rejects(check(mode,'TR-03','已通过',{completion_tasks_r2c5:'验收结果：通过'}),/completion_tasks_r2c5/u)
  })
  test('D01 '+mode+' invalid locators, failed tests and counts cannot substantiate a pass',async()=>{
    for(const ref of badProof)await assert.rejects(check(mode,ref,'已通过'),/completion_tasks_r1c5.*同一行/u,ref)
  })
  test('D01 '+mode+' preserves evidence, conditions, pending status and non-test actions',async()=>{
    for(const ref of ['TR-03','TR-21 缺陷0项','测试报告 TR-11 共10份','验收报告 #123','测试日志-22','实测记录 TR-2','测试报告.xlsx','测试报告 https://example.org/test/1','《联调记录》'])
      await check(mode,ref,'本项已通过')
    for(const status of ['不合格','未通过','未达标','验收结果：不通过','拟通过评审','待验证','仅通过接口获取数据','通过率 50%',
      '测试通过后才可提交','若本项已通过，再提交评审','试点目标：验收通过','已通过审批','验收通过？','尚未验证成功','流程完成不等于实测通过'])
      await check(mode,'未提供测试记录',status)
    await check(mode,'','已通过测试（TR-100）')
  })
}
test('D01 negative and missing evidence cannot close a structured gate',()=>{
  for (const ref of badProof) {
    const out=reviewScenarios({kind:'acceptance',checks:[{id:'A',expected:'完成'}],records:[{id:'A',expected:'完成',ref,observed:'完成',environment:'沙箱'}]})
    assert.equal(out.results[0].status,'待验证',ref)
  }
})
