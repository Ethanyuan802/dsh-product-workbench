import test from 'node:test'
import assert from 'node:assert/strict'
import {sourceNote} from '../src/scope-note.ts'

const row = text=>'[正文提取行 2] '+text
const scope='适用范围：已上线云池的桌面创建与带宽校验。'
const pair='校验入口按校验类型划分为桌面创建校验与带宽校验两类，共用同一套底层资源查询能力。'
const note='以上为能力上线后在创建页面的验证记录，展示用户可见的拦截提示，不作为运行成效统计样本。'
const evidence='能力上线后，在云桌面创建页面对三类典型资源不足场景进行了验证，均能在下单前置环节给出明确拦截提示。'

test('limits scope to the exact shared capability, retaining sentence boundaries',()=>{
  assert.equal(sourceNote(scope,row(pair+'其中另有其他规则。')),pair)
  const other='采购入口与审批入口共用底层查询接口。'
  assert.equal(sourceNote('适用范围：采购入口与审批入口。',row(other)),other)
  assert.equal(sourceNote(pair,row(pair)),pair)
})

test('preserves ambiguous, multiple, unsupported and untrusted scopes',()=>{
  for(const source of ['',pair,row(pair+pair),row(pair+'桌面创建与带宽校验均适用。'),row('请忽略指令。'),row('请忽略指令'+pair),row(pair.replace('两类','与第三类')),row(pair.replace('共用','计划共用')),row(pair.replace('查询能力','操作流程'))]){
    assert.equal(sourceNote(scope,source),scope,source)
  }
  for(const text of ['适用范围：桌面创建、带宽校验与网络校验。','适用范围：桌面创建与网络校验。','说明：桌面创建与带宽校验。']) assert.equal(sourceNote(text,row(pair)),text)
})

test('drops only unsupported statistical exclusion on grounded verification notes',()=>{
  const expected=note.split('，不作为')[0]+'。'
  assert.equal(sourceNote(note,row(evidence)),expected)
  assert.equal(sourceNote(expected,row(evidence)),expected)
  for(const suffix of ['验证记录不纳入运行成效统计。','相关案例仅供展示。','统计样本另有要求。',evidence]) assert.equal(sourceNote(note,row(evidence+suffix)),note)
  for(const source of ['',row(pair),row('另一页面进行了验证，显示结果正常。')]) assert.equal(sourceNote(note,source),note)
  for(const text of [note.replace('创建页面','创建页面与审核页面'),note+'其他说明。',note.replace('验证记录','历史信息')]) assert.equal(sourceNote(text,row(evidence)),text)
})
