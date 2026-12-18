import assert from 'node:assert/strict'
import test from 'node:test'
import {sourceStageChecks,changedScope} from '../src/stage-evidence.ts'
test('Different phases of adjacent items remain linked to their source rows',()=>{
 const t=[{field:'deck.slides.1.body',text:'通知服务评审中',id:6}]
 const e=[{content:'[正文提取行 1] 邮件通知\t开发中\t甲组\n[正文提取行 2] 短信通知\t需求评审中\t乙组\n外部通知\t联调中\t密码'}]
 assert.deepEqual(sourceStageChecks(t,e),[{id:6,原件同一行:[{name:'邮件通知',state:'开发中'},{name:'短信通知',state:'需求评审中'}]}])
 assert.deepEqual(sourceStageChecks(t,[{content:'通知服务\t研发中\n通知中心\t研发中'}]),[])
})
test('Changing the failure point, work stage or staff scope needs explicit evidence',()=>{
 assert.ok(changedScope('安装失败','部署可能失败'))
 assert.ok(changedScope('服务开发中','服务需求评审中'))
 assert.ok(changedScope('全口径约50人','研发约50人'))
 assert.equal(changedScope('登录失败','用户登录时失败'),undefined)
 assert.equal(changedScope('测试失败提示优化','安装失败提示优化'),undefined)
})
import {expandsStage} from '../src/stage-evidence.ts'
test('A split must use every row exactly, and preserve the context outside that clause',()=>{
 const docs=[{content:'[第1行] 失败通知\t开发中\n[第2行] 发货通知\t需求评审中'}]
 const before='订单：通知评审中。',after='订单：失败通知开发中，发货通知需求评审中。'
 assert.ok(expandsStage(before,after,docs))
 for(const edit of [after.replace('订单','生产'),after.replace('发货','物流'),after.replace('开发中','已上线'),after.replace('需求评审','研发')])assert.equal(expandsStage(before,edit,docs),false)
 assert.equal(expandsStage(before,after,[...docs,...docs]),false)
 assert.equal(expandsStage(before,after,[{content:docs[0].content+'\n告警通知\t待上线'}]),false)
})
import {revisionRisk} from '../src/revision-check.ts'
test('a last-minute style pass cannot silently drop the comparison basis or replace the failing step',()=>{
 for(const [find,replace]of [['同性能存储每台3元','存储每台3元'],['登录失败','开通失败'],['若需加快交付，建议增加投入','建议增加投入']]){
   assert.ok(revisionRisk([{type:'pptx.replaceText',find,replace,slide:2}]).length>0)
 }
})
