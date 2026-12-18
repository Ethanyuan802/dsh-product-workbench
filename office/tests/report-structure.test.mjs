import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {materialInstructions} from '../../presets/material.js'
import {materials} from '../../presets/materials.js'
import {presetScope} from '../../presets/guided-intake.js'
import {loadPresentationCatalog} from '../src/presentation-catalog.ts'
import {reviewContent} from '../src/quality.ts'
import {editorialAside,reportStructure} from '../src/report-structure.ts'
import {bindTargets,editDraft,reviewHints} from '../src/report-editor.ts'

const checks=(...slides)=>reviewContent('deck',{slides}).filter(s=>s.startsWith('汇报结构提醒')).join('\n')
test('Formal generation instructions agree on native delivery, opening context and content-dependent layouts',async()=>{
 const skill=await readFile(new URL('../assets/pm-report/SKILL.md',import.meta.url),'utf8')
 for (const text of [skill,...materials.map(materialInstructions)]) {
   for(const word of ['业务背景','工作来由','业务结论','总分数量一致','取证','回执','matrix','timeline','comparison','ledger','evidence','原生可编辑','不附 PDF'])assert.ok(text.includes(word),word)
   assert.doesNotMatch(text,/否则用 office_export_pdf|开头直接报告本期|优先用 key-message|首张正文从总体变化|正式呈报先讲已核结果/u)
 }
 assert.match(presetScope,/默认只交付.*DOCX.*PPTX.*XLSX.*PDF.*内部检查.*不传给 present/u)
})
test('All four scene catalogs describe the optional lead and keep their full mode slot counts',async()=>{
 const catalog=await loadPresentationCatalog(fileURLToPath(new URL('../assets',import.meta.url)),20*1024*1024)
 for(const {id} of catalog.list().templates) {
   const info=catalog.list(id)
   assert.match(info.discussionGuide.lead,/仅讨论稿.*body.*90.*note.*100.*evidence/u)
   const full=await catalog.prepare(id,{title:'采购进度'},'full')
   assert.equal(full.slots.length,info.slides.length)
 }
})
test('Count mismatches are advisory and tied to a page, including numbered prose and native tables',()=>{
 const item={type:'key-message',title:'四项重点工作',body:'围绕排队问题开展以下工作。',bullets:['区分业务类别','分时取号','增设专窗']}
 const table={type:'table',title:'三项措施',columns:['场景','处理'],rows:[['大厅','分流'],['线上','预约'],['合计','两项']]}
 const original=structuredClone([item,table])
 const result=checks({type:'cover',title:'简报'},item,table)
 assert.match(result,/第2页.*总述为4.*列出3/u)
 assert.match(result,/第3页.*总述为3.*列出2/u)
 assert.deepEqual([item,table],original)
 assert.match(checks({title:'工作进展',body:'主要有三个方面。一是分流，二是预约。'}),/总述为3.*列出2/u)
 assert.match(checks({title:'工作进展',body:'共有三项措施。一是分流，三是预约。'}),/跳号/u)
 assert.doesNotMatch(checks({...item,title:'三项重点工作'}, {...table,body:'其中仅列两项。'}),/总分数量/u)
 assert.match(reviewContent('document',{title:'工作汇报',blocks:[{type:'paragraph',text:'三个方面。一是分流，二是预约。'}]}).join(''),/总分数量/u)
})
test('Keep factual constraints and quoted speech, flag writing asides without changing them',()=>{
 for(const s of ['样机不是生产设备。','本指标未经验证。','待取证','无法据此判断，需补充取证。'])assert.ok(editorialAside(s),s)
 for(const s of ['未经验证的设备不得入网。','用户原话：样机不是生产设备。','设备未通过验收。','仅在样机上开展了试验。','支持现场取证。'])assert.ok(!editorialAside(s),s)
 assert.match(reviewContent('template',{slots:[{s:'本指标未经验证。'}]}).join(''),/审核旁白/u)
 assert.deepEqual(reviewContent('document',{title:'取证操作手册',blocks:[{text:'待取证'}]}),[])
})
test('Sparse lists and context-free tables get specific advice, with no blanket three-item rule',()=>{
 assert.match(checks({type:'key-message',title:'措施',bullets:['01 受理','02 据实登记','03 反馈']}),/合并/u)
 assert.match(checks({type:'table',title:'工作进展',rows:[['预约','已完成']]}),/body.*note/u)
 assert.match(checks({type:'flow',title:'办理',steps:[{actor:'甲方',action:'提交申请'}]}),/业务价值/u)
 assert.equal(checks({type:'table',title:'预约办理',body:'原先到店取号，客户集中到店造成排队。',note:'提前预约后，客户可选择空闲时段。',rows:[['预约','已完成']]}),'')
 assert.equal(checks({type:'chart-with-insights',title:'变化',body:'日均办理量',insights:['旺季增量主要来自夜间。']}),'')
 assert.equal(checks({type:'key-message',title:'预约办理',body:'原先客户集中到店，现可在线预约和修改时间，避免集中等候。',bullets:['到店前按时段预约','预约后通过短信通知','改期后释放原有名额']}),'')
})
test('Table layout stays out of editable IDs, native limits also hold for contextual and compact flows',()=>{
 const flow={type:'flow',title:'审批',steps:[{actor:'经办人',action:'提交申请'}],exception:'材料缺失退回'}
 const table={type:'table',layout:'timeline',body:'制度变化',title:'本期工作',note:'改为线上办理'}
 const limits=Object.fromEntries(bindTargets({deck:{slides:[table,flow]},lead:table,flow:{...flow,body:'协同处理'}}).targets.map(t=>[t.field,t.max]))
 assert.ok(!Object.keys(limits).some(k=>k.endsWith('.layout')))
 for(const k of ['deck.slides.0','lead'])assert.deepEqual([limits[k+'.body'],limits[k+'.note']],[90,100])
 assert.deepEqual([limits['flow.body'],limits['flow.steps.0.action'],limits['flow.exception']],[90,40,65])
 assert.deepEqual([limits['deck.slides.1.steps.0.action'],limits['deck.slides.1.exception']],[20,42])
})
test('Review hints reach the two local mock passes and insertion of defensive commentary is rejected',async()=>{
 const draft={deck:{slides:[{type:'key-message',title:'三项措施',bullets:['新增预约','分时到店']}]}}
 const hints=reviewHints(bindTargets(draft).targets,[])
 assert.match(hints.汇报结构核对.join(''),/总述为3/u)
 const systems=[]
 const result=await editDraft(draft,{request:'正式汇报',evidence:[],unread:0,partial:false},{},async(system,text)=>{
   systems.push(system)
   assert.deepEqual(JSON.parse(text).checks.汇报结构核对,hints.汇报结构核对)
   return {ok:true,model:'mock',text:'E|2|说明|待取证\nEND|1|0'}
 },()=>{})
 assert.equal(systems.length,2)
 assert.match(systems[1],/业务背景/u)
 assert.deepEqual(draft,result.draft)
 assert.match(result.notes.join(''),/新增审核旁白/u)
 assert.deepEqual(reportStructure([{field:'lead.body',text:'“样机不是成品”'}]),[])
})
test('Synthetic fragments review wording without inventing a sparse page',()=>{
 const preview={slides:[{type:'key-message',title:'正文标题',bullets:['甲','乙','丙']}]}
 assert.deepEqual(reviewContent('deck',preview,{textOnly:true}),[])
 preview.slides[0].bullets[0]='待取证'
 const result=reviewContent('deck',preview,{textOnly:true}).join('')
 assert.match(result,/审核旁白/u)
 assert.doesNotMatch(result,/要点较少/u)
})
test('Moving a drafting aside to the receipt cannot promote a sample to production or drop its context',async()=>{
 const draft={deck:{slides:[{type:'key-message',title:'试验进展',body:'样机已完成试验。',bullets:['样机不是量产设备。','样机在实验室完成测试。']}]}}
 const result=await editDraft(draft,{request:'正式汇报',evidence:[],unread:0,partial:false},{},async()=>({
   ok:true,model:'mock',text:'E|2|范围|已完成试验。\nE|3|结论|样机已量产。\nE|4|简化|样机完成测试。\nEND|3|0'
 }),()=>{})
 assert.deepEqual(draft,result.draft)
 assert.match(result.notes.join(''),/保留原有试验对象、环境和阶段/u)
})
