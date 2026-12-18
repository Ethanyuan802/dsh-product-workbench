import {actionCases} from '../src/action-review.ts'
import {bindTargets,editDraft} from '../src/report-editor.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
const deck={slides:[{type:'table',title:'后续工作',columns:['领域','项目情况','拟开展工作','检验结果'],rows:[['办公','园区2万席、分部50席储备','开展分部试点','形成样板'],['服务','客户准入要求严格','提交方案','反馈客户意见']]}]}
test('Match evidence and decision cells by row without authorizing the complete table',()=>{
 const {targets}=bindTargets({deck})
 const rows=actionCases(targets,'请汇报')
 assert.equal(rows.length,2)
 assert.ok(rows.every(r=>r.cells.length===2&&r.cells[0].field.endsWith('.2')))
 assert.equal(actionCases(targets,'只转述').length,0)
 assert.equal(actionCases(bindTargets({deck:{slides:[{...deck.slides[0],title:'现状',columns:['分类','项目','当前状态','结果']}]}}).targets,'汇报').length,0)
})
test('Targeted action review cannot mutate facts, other columns or new numbers',async()=>{
 const input={request:'汇报',partial:false,unread:0,evidence:[{digest:'abc',content:'园区2万席、分部50席储备。客户准入要求严格。',partial:false}]}
 const result=await editDraft({deck},input,{},async(_,text)=>{
  const {cases}=JSON.parse(text)
  if(!cases)return {ok:true,text:'END|0|0',model:'tester'}
  return {ok:true,text:['E|1|改标题|新标题','E|'+cases[0].cells[0].id+'|补对象|核对园区采购阶段，同时开展分部试点','E|'+cases[1].cells[0].id+'|补值|提交35份方案','END|3|0'].join('\n'),model:'tester'}
 },()=>{})
 const slide=result.draft.deck.slides[0]
 assert.equal(slide.title,'后续工作')
 assert.equal(slide.rows[0][2],'核对园区采购阶段，同时开展分部试点')
 assert.equal(slide.rows[1][2],'提交方案')
 assert.ok(result.notes.some(n=>n.startsWith('行动复核')))
})
