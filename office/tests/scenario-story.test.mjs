import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {readFile} from 'node:fs/promises'
import {loadPresentationCatalog} from '../src/presentation-catalog.ts'
import {openingReview} from '../src/scenario-writing.ts'
import {reviewContent} from '../src/quality.ts'
import {materialInstructions} from '../../presets/material.js'
import {materials} from '../../presets/materials.js'
const catalog=await loadPresentationCatalog(fileURLToPath(new URL('../assets',import.meta.url)),2000000)
const id='product-launch-plan'
const fields={title:'办公助理发布方案',function_scenes:'面向省分客户经理，核对客户现有终端能否复用。',deployment_mode:'按企业授权。',decision_request:'试用后评审。'}
test('The launch plan has actual phase, channel, support and offer fields in discussion mode only', async()=>{
 const list=catalog.list(id), additional=list.discussionGuide.additionalSections
 const input={...fields,launch_channels:'从客户端申请',launch_support:'客服登记并交研发处理',launch_schedule_r1c1:'试点期',launch_schedule_r1c2:'省分客户经理',launch_offer:'按用户授权'}
 const plan=await catalog.prepare(id,input,'discussion')
 const index=key=>plan.slots.findIndex(s=>s[key])
 assert.ok(index('launch_schedule_r1c1')>index('function_scenes'))
 assert.ok(index('deployment_mode')>index('launch_channels'))
 assert.ok(index('decision_request')>index('launch_offer'))
 for (const item of additional.flatMap(x=>x.fields))assert.equal(catalog.fieldLimits(id)[item.key],item.maxLength)
 assert.ok(plan.sections.every(s=>!s.missing.some(m=>m.startsWith('launch_'))))
 assert.equal((await catalog.prepare(id,fields,'full')).slots.length,list.slides.length)
 assert.equal((await catalog.prepare(id,fields,'discussion')).sections.length,list.slides.length)
 await assert.rejects(catalog.prepare(id,input,'full'),/未定义/)
 await assert.rejects(catalog.prepare('rd-acceptance',{title:'项目',launch_channels:'无'},'discussion'),/未定义/)
 await assert.rejects(catalog.prepare(id,{...fields,launch_offer:'甲'.repeat(151)},'discussion'),/订购和授权方式/)
})
test('Reject author prompts in a PRD heading or table label, but keep customer statements and FAQs',()=>{
 const check=(block,title='客户管理需求分析')=>reviewContent('document',{title,blocks:[block]})
 for(const text of ['优先替谁解决哪一步的问题？','首版交付到什么程度就值得用？']){
  assert.throws(()=>check({type:'heading',text}),/写作提示/)
  assert.throws(()=>check({type:'table',columns:['问题','结论'],rows:[[text,'内容']]}),/写作提示/)
  assert.doesNotThrow(()=>check({type:'paragraph',text:'客户访谈原话“'+text+'”'}))
  assert.doesNotThrow(()=>check({type:'heading',text},'产品常见问题'))
 }
})
test('Detect a decision or arbitrary pilot limit replacing a project introduction',()=>{
 for (const title of ['本次不具备发布条件，建议暂缓发布','首批只覆盖公开静态资料，复评后再议扩大']){
  const warnings=openingReview(id,{title},[fields])
  assert.match(warnings.join(' '),/开篇复核/)
  assert.match(warnings.join(' '),/上市节奏/)
 }
 assert.deepEqual(openingReview(id,{title:'客户可通过查询核对适配版本',body:'企业在更换终端时需核对产品适配清单。'},[{launch_schedule_r1c1:'首批试点',launch_channels:'客户经理演示'}]),[])
 const plan=materialInstructions(materials.find(m=>m.templateId===id))
 assert.match(plan,/上市节奏/)
 assert.match(plan,/launch_support/)
 assert.doesNotMatch(plan,/据此判断能否放行/)
})
test('The shipped requirements guide no longer asks the writer to open with decision questions',async()=>{
 const skill=await readFile(new URL('../../presets/skills/product-pm-requirements/SKILL.md',import.meta.url),'utf8')
 assert.match(skill,/项目背景与需求来源/)
 assert.doesNotMatch(skill,/优先替谁解决哪一步的问题|首版交到什么程度就值得试用|终端适配要求/)
})
test('Plans do not solicit a premature go/no-go decision. Actual release claims still require evidence',async()=>{
 const check=async patch=>reviewContent('template',{templateId:id,slots:(await catalog.prepare(id,{title:'办公助手发布方案',function_scenes:'客户经理查询公开资料。',launch_channels:'客户经理定向邀约企业。',...patch},'discussion')).slots})
 assert.doesNotMatch((await check({launch_schedule_r1c1:'试用结束后复盘'})).join(''),/放行条件/)
 assert.match((await check({function_rollout:'已获准正式发布。'})).join(''),/放行条件/)
 await assert.rejects(check({decision_request:'已获准正式发布。'}),/放行条件/)
})
