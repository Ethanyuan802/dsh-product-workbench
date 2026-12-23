import test from 'node:test'
import assert from 'node:assert/strict'
import {classifyDingIntent as classify,taskSearchTerm,extractOnlineUrl,extractMessageOnlineUrl} from '../src/ding-intent.ts'

test('Requested outputs outrank the formats of sources and nearby unrelated files',()=>{
  for(const [text,kind] of [
    ['参考上周的 PPT 写成 Word','word'],['请根据 Word 文档起草一份 PPT','ppt'],
    ['请把腾讯文档中的材料整理成 Word','word'],['请将研发月报做成汇报 PPT','ppt'],
    ['请把周报填到在线表格','online'],['填 D12:E20','excel'],
    ['请用上周的 Excel 制作汇报胶片','ppt'],['请提交Word，不必交PPT','word'],
    ['提交书面稿，附件 PPT 仅供参考','word'],['帮我写一份研发月报','word'],
    ['请更新附件中的设备登记表','excel'],['请在腾讯文档里填写接待安排','online'],
  ])assert.deepEqual(classify(text).kinds,[kind],text)
  assert.equal(classify('根据材料做一套培训幻灯片',['培训讲义.docx','计划表.xlsx']).kind,'ppt')
  assert.equal(classify('请完成会议材料',['会议材料模板.docx']).kind,'word')
  assert.equal(classify('请填报研发月报',['研发月报模板.xlsx']).kind,'excel')
  assert.equal(classify('请按时交付，附表仅供参考',['参考.xlsx']).kind,'unknown')
  assert.equal(classify('请把相关材料发我').confidence,'low')
})
test('Requested prose outranks source spreadsheets, including polite or unpunctuated requests',()=>{
  for(const text of [
    '请根据附件数据，撰写研发项目月报','请参考统计表，整理跨事业部融合Word材料',
    '请参考附件 Excel，撰写情况说明','帮我结合统计表写一份情况说明',
    '麻烦参考上月PPT，起草一份产品调研报告',
  ])assert.deepEqual(classify(text,['统计表.xlsx']).kinds,['word'],text)
  assert.deepEqual(classify('请参考统计表，制作汇报 PPT',['数据.xlsx']).kinds,['ppt'])
  assert.deepEqual(classify('请参考项目月报，填写附件统计表',['统计表.xlsx']).kinds,['excel'])
  assert.deepEqual(classify('请填写研发项目月报',['研发月报模板.xlsx']).kinds,['excel'])
  assert.deepEqual(classify('请根据模板填报研发项目月报',['研发月报模板.xlsx']).kinds,['excel'])
  assert.deepEqual(classify('请参考统计表，撰写情况说明并提交汇报 PPT').kinds,['word','ppt'])
})
test('A single request can name more than one deliverable without fabricating a format',()=>{
  assert.deepEqual(classify('请分别交Word、PPT和Excel').kinds,['word','ppt','excel'])
  assert.deepEqual(classify('请提交书面说明和汇报PPT').kinds,['word','ppt'])
  assert.deepEqual(classify('请准备路演 PPT 和 Word 版文字稿').kinds,['ppt','word'])
  assert.deepEqual(classify('提供书面材料，另在在线表格填报').kinds,['word','online'])
  assert.deepEqual(classify('请准备附件',['报告模板.docx','PPT模板.pptx']).kinds,['word','ppt'])
  assert.equal(classify('请交材料，模板见附件').kind,'unknown')
})
test('Natural commands reduce to a topic without rewriting ordinary keywords, file names or quoted subjects',()=>{
  for(const [raw,query] of [
    ['帮我把研发月报写成Word','研发月报'],['帮我去钉钉搜一下设备清单，填第 5 行','设备清单'],
    ['请按《产品路演》做成十页 PPT','产品路演'],['请把研发月报填到在线表格','研发月报'],
    ['帮我把协作台进展整理成3页PPT','协作台进展'],['请在腾讯文档填写设备清单','设备清单'],
    ['研发月报 写Word','研发月报'],['工作日程安排.xlsx','工作日程安排.xlsx'],
    ['请根据研发项目月报做 PPT 汇报','研发项目月报'],
    ['请根据原来的研发验收方案生成 2 页 PPT，讲下周安排','研发验收方案'],
    ['请 根据 AI 协作台 生成 两 页 PPT 汇报','AI 协作台'],
    ['请参考之前的设备清单 写 一份 Word 文档','设备清单'],
    ['产品特点','产品特点'],['钉钉文档','钉钉文档'],['服务清单','服务清单'],
  ])assert.equal(taskSearchTerm(raw),query,raw)
})
test('Online links are canonical and unique, with only allowed document paths and no credentials',()=>{
  const a='https://alidocs.dingtalk.com/i/nodes/'+'AA012345'.repeat(4)
  const b='https://docs.qq.com/sheet/BD12345'
  assert.equal(extractOnlineUrl('标题 '+a+'?token=SECRET 和 '+a+'#tab'),a)
  assert.equal(extractOnlineUrl('请填写（'+b+'?tab=Z）。'),b)
  assert.equal(extractMessageOnlineUrl({text:'共享文档',card:{linkUrl:a+'?auth=secret'}}),a)
  assert.equal(extractMessageOnlineUrl({text:b,resourceRefs:[{url:a}]}),undefined)
  for(const input of [
    a+' '+b,'https://docs.qq.com.evil.example/sheet/ABCD','https://evil.example/redirect?to='+b,
    'http://docs.qq.com/doc/ABC','https://user:secret@docs.qq.com/sheet/ABC',
    'https://docs.qq.com/redirect?x=1','https://docs.qq.com/sheet/../doc/ABC',
    'https://docs.qq.com/sheet/ABC%3Ftoken','https://docs.dingtalk.com/redirect/ABC',
  ])assert.equal(extractOnlineUrl(input),undefined,input)
})
