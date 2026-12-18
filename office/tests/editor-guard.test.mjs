import assert from 'node:assert/strict'
import test from 'node:test'
import {protectReportFacts as guard} from '../src/editor-guard.ts'

test('Reject changed amounts, scales, units, fractions and directional claims',()=>{
 for(const [a,b] of [
  ['收入增长','增长三成'],['收入增长三成','收入增长五成'],['用户增长12%','用户下降12%'],
  ['利润增加12个百分点','利润增加12%'],['预算为5万元','预算为5亿元'],
  ['收入同比增加4%','收入环比增加4%'],['用户增加3万户','用户增加3户'],
  ['试用12家','试用12户'],['上限不超过10台','至少10台'],['收益为-1.2亿元','收益为1.2亿元'],
  ['收入约100万元','收入100万元'],['收入增长','收入下滑'],
 ])assert.ok(guard(a,b),a+' → '+b)
})
test('Do not interchange categories, counts, outcomes or trial scope',()=>{
 for(const [a,b] of [
  ['甲省预计12家、乙省试点3家','乙省12家'],['甲省预计12家','乙省预计12家'],
  ['甲省12家、乙省3家','乙省12家、甲省3家'],['收入30万元，支出20万元','收入20万元，支出30万元'],
  ['甲省已验收，乙省待验收','甲省待验收，乙省已验收'],
  ['线上增加10%，线下减少10%','线上下降10%，线下增长10%'],
  ['甲省试点3家','甲省全面覆盖3家'],['待验收','待上线'],['东部12家、西部3家','东部3家、西部12家'],
 ])assert.ok(guard(a,b),a+' → '+b)
})
test('Retain explicit uncertainty, rejection, plans and billability',()=>{
 for(const [a,b] of [
  ['尚未验收','验收通过'],['待验收','已完成验收'],['未通过验收','通过验收'],
  ['不计费','计费'],['预计覆盖','覆盖'],['计划上线','正式上线'],['拟开展试用','已开展试用'],
  ['不得转借','允许转借'],['尚未完成','已完成'],['免费使用','付费使用'],
 ])assert.ok(guard(a,b),a+' → '+b)
})
test('Accept equivalent wording, punctuation and reordered intact facts',()=>{
 for(const [a,b] of [
  ['甲省预计覆盖１２家企业。','甲省预期覆盖12家。'],['收入同比增长三成','营收同比增加30%'],
  ['尚未验收','待验收'],['不计费','免收费用'],['上下线无需手动配置','上下线时不必手动配置'],
  ['甲省12家、乙省3家','乙省3家，甲省12家'],['投入1,200万元','投入1200万元'],
  ['用户新增10%','用户增长10%'],['该服务已完成验收','该服务验收已完成'],['工作情况','试用进展'],
 ])assert.equal(guard(a,b),undefined,a+' → '+b)
})
import {restoresQualifier} from '../src/editor-guard.ts'
test('A source-supported modifier can only be inserted into the unchanged complete clause',()=>{
 const doc=[{content:'[正文提取行 1] 预计覆盖12家门店。审核通过后可开展试点。尚未完成入场验收。'}]
 assert.equal(restoresQualifier('覆盖12家门店','预计覆盖12家门店。',doc),true)
 assert.equal(restoresQualifier('完成入场验收','尚未完成入场验收',doc),true)
 assert.equal(restoresQualifier('完成入场验收','未完成入场验收',doc),false)
 assert.equal(restoresQualifier('覆盖10家门店','预计覆盖12家门店',doc),false)
 assert.equal(restoresQualifier('覆盖12家客户','预计覆盖12家门店',doc),false)
 assert.equal(restoresQualifier('预计覆盖12家门店','覆盖12家门店',doc),false)
 assert.equal(restoresQualifier('覆盖12家门店','计划覆盖12家门店',doc),false)
})
