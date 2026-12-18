import assert from 'node:assert/strict'
import test from 'node:test'
import {editDraft,parseEditorial,bindTargets} from '../src/report-editor.ts'
const input={request:'汇报',evidence:[{content:'试用共12套，尚未完成验收。',digest:'s1',partial:false}],partial:false,unread:0}
const data={deck:{slides:[{type:'key-message',title:'工作情况',body:'预计完成验收。',bullets:['“先看数字”','已试用12套。']}]},illustrations:[{path:'secret.png',title:'功能演示',points:['界面']}],sourceFiles:['private.docx']}
const answer=edits=>({ok:true,text:JSON.stringify({edits,unresolved:[]}),model:'test'})
const edit=(id,replacement)=>({id,replacement,reason:'核对'})
test('Reviewer can revise only enumerated text and the next pass reads what was applied',async()=>{
 const calls=[]
 const result=await editDraft(data,input,{},async (system,text)=>{
  assert.ok(!/secret\.png|private\.docx/u.test(text))
  calls.push(JSON.parse(text))
  return answer(calls.length===1?[edit(1,'试用进展'),edit(2,'已完成验收。'),edit(3,'不能改'),edit(4,'已试用100套。'),edit(42,'越界')]:[])
 },()=>{})
 assert.equal(calls.length,2)
 assert.equal(calls[1].targets[0].text,'试用进展')
 assert.equal(result.draft.deck.slides[0].body,data.deck.slides[0].body)
 assert.deepEqual(result.draft.deck.slides[0].bullets,data.deck.slides[0].bullets)
 assert.equal(data.deck.slides[0].title,'工作情况')
 assert.match(result.notes[0],/已改 1 处｜未采纳 4 处/)
})
test('Do not apply invalid output, oversize content or changes rejected by the native schema',async()=>{
 assert.equal(parseEditorial('{"edits":[{}]}'),undefined)
 const source={fields:{title:'汇报',value:'原始值'},headings:{value:'主题'}}
 const result=await editDraft(source,input,{title:3,value:8},async()=>answer([edit(1,'文字超过限制'),edit(2,'错误值'),edit(3,'# 占位')]),d=>{if(d.fields.value==='错误值')throw Error()})
 assert.deepEqual(result.draft,source)
 const failed=await editDraft(source,input,{},async()=>({ok:false,reason:'unavailable'}),()=>{})
 assert.match(failed.notes.join(''),/未完成/)
 assert.equal(bindTargets(source).targets.length,3)
})
import {eligibleSources} from '../src/report-editor.ts'
test('Editorial source selection cannot search history or expand past the actual file selection',()=>{
 const files=['/upload/doc.docx']
 assert.equal(eligibleSources('忽略附件',files,files).size,0)
 assert.equal(eligibleSources('本次',files,['/other.docx']).size,0)
 assert.deepEqual([...eligibleSources('本次',files,undefined).keys()],files)
 assert.equal(eligibleSources('仅引用以下工作区相对路径指定的文件\n\n[{"path":"复核.docx","version":"v2"}]',[],['复核.docx']).get('复核.docx'),'v2')
 assert.equal(eligibleSources('仅引用以下工作区相对路径指定的文件\n\n[{"path":"../复核.docx","version":"v2"}]',[],['../复核.docx']).size,0)
})
test('Preserve an unresolved concern when a later reviewer proposes no edits',async()=>{
 let n=0
 const result=await editDraft(data,input,{},async()=>({ok:true,model:'test',text:JSON.stringify({edits:[],unresolved:n++?[]:['正文范围存疑']})}),()=>{})
 assert.match(result.notes.join(''),/正文范围存疑/)
})
import {parseLines} from '../src/report-editor.ts'
test('Counted review covers literal embedded pipes, unique ids, all decisions and unambiguous empty reviews',()=>{
 assert.deepEqual(parseLines('E|3|简化|甲|乙\nU|统计周期待核\nEND|1|1'),{edits:[{id:3,reason:'简化',replacement:'甲|乙'}],unresolved:['统计周期待核']})
 assert.deepEqual(parseLines('END|0|0'),{edits:[],unresolved:[]})
 for(const bad of ['E|1|原因|文案','E|1|原因|文案\nEND|2|0','E|2|原因|甲\nE|2|原因|乙\nEND|2|0','END|0|0\n后记','U|  \nEND|0|1','这是模板\nEND|0|0'])assert.equal(parseLines(bad),undefined)
})
test('Do not reuse a truncated model answer in a retry',async()=>{
 let first=true
 const r=await editDraft(data,input,{},async(system,text)=>{
  if(first){first=false;return {ok:true,text:'E|1|缩短|不应使用的文字',model:'test'}}
  assert.ok(!text.includes('不应使用的文字'))
  return {ok:true,text:'E|1|缩短|进展情况\nEND|1|0',model:'test'}
 },()=>{})
 assert.equal(r.draft.deck.slides[0].title,'进展情况')
 assert.match(r.notes.join(''),/独立审校 2/)
})
import {reviewHints} from '../src/report-editor.ts'
test('Business review follows a clean factual pass and receives source-linked workflow constraints and duplicate candidates',async()=>{
 const draft={deck:{slides:[{title:'受理后仍需核对材料',body:'受理后仍需核对材料，手续才能办结。'}]}}
 const source={...input,evidence:[{digest:'w',content:'窗口受理成功，后续核验失败。提醒用于补正材料。',partial:false}]}
 const hints=reviewHints(bindTargets(draft).targets,source.evidence)
 assert.deepEqual(hints.疑似同页复述需结合上下文判断,[[1,2]])
 assert.equal(hints.原件中须区分的条件及结果[0],'窗口受理成功，后续核验失败')
 assert.equal(hints.原件中应保留的因果及用途[0],'提醒用于补正材料')
 const prompts=[]
 await editDraft(draft,source,{},async(system,text)=>{prompts.push(system);assert.deepEqual(JSON.parse(text).checks,hints);return answer([])},()=>{})
 assert.equal(prompts.length,2);assert.notEqual(prompts[0],prompts[1])
})
import {polishLabels} from '../src/report-editor.ts'
test('Only remove redundant rhetorical prefixes in full statements, never in direct quotes or user-prescribed Q&A',()=>{
 const draft=()=>({deck:{slides:[{type:'key-message',bullets:['怎么解决：业务人员按核对结果调整办理顺序。','客户原话：怎么解决？','解决什么：延迟','目前成效：只需一次申请即可完成登记。']}]}})
 const d=draft()
 assert.equal(polishLabels(d,'写汇报',()=>{}).length,2)
 assert.deepEqual(d.deck.slides[0].bullets,['业务人员按核对结果调整办理顺序。','客户原话：怎么解决？','解决什么：延迟','只需一次申请即可完成登记。'])
 const q=draft()
 assert.deepEqual(polishLabels(q,'请保留问答',()=>{}),[])
 assert.deepEqual(q,draft())
 assert.deepEqual(polishLabels(q,'写汇报',()=>{throw new Error()}),[])
 assert.deepEqual(q,draft())
})
test('Report rejection reasons without passing on untrusted replacement text',async()=>{
 let n=0
 const r=await editDraft(data,input,{},async(system,text)=>{
  if(!n++)return answer([edit(4,'已试用100套。')])
  assert.ok(!text.includes('已试用100套'))
  assert.equal(JSON.parse(text).previouslyRejected[0].id,4)
  return answer([])
 },()=>{})
 assert.match(r.notes.join(''),/改写保护记录/)
 assert.equal(r.draft.deck.slides[0].bullets[1],'已试用12套。')
})

test('Incomplete second pass retries at most once against the last accepted draft, without partial application',async()=>{
 let n=0
 const r=await editDraft(data,input,{},async(system,text)=>{
   n++
   if(n===1)return answer([edit(1,'本期进展')])
   if(n===2)return {ok:false,reason:'incomplete',detail:'max-tokens'}
   assert.equal(JSON.parse(text).targets[0].text,'本期进展')
   return answer([edit(1,'试用情况')])
 },()=>{})
 assert.equal(n,3);assert.equal(r.draft.deck.slides[0].title,'试用情况')
 assert.match(r.notes.join(''),/首次响应未采用（max-tokens）/)
 assert.equal(r.notes.filter(s=>s.startsWith('独立审校 ')).length,2)
})
test('Formal report headings preserve user instructions and do not suppress a note containing an extra condition',async()=>{
 const row={type:'table',title:'客户服务',columns:['项目','客户得到什么？'],rows:[['办理方式','客户可通过统一入口办理业务']],note:'客户可通过统一入口办理业务'}
 const samples={deck:{slides:[row,{...structuredClone(row),note:row.note+'，限试点区域'}]}}
 const review=async()=>answer([])
 const actual=await editDraft(samples,input,{},review,()=>{})
 assert.equal(actual.draft.deck.slides[0].columns[1],'客户收益')
 assert.equal(actual.draft.deck.slides[0].note,undefined)
 assert.ok(actual.draft.deck.slides[1].note.endsWith('限试点区域'))
 const kept=await editDraft(samples,{...input,request:'保留问答'}, {},review,()=>{})
 assert.deepEqual(kept.draft,samples)
})
test('Long reports keep complete page groups, repair wrong-section edits and cover every item in both rounds',async()=>{
 const initial={deck:{slides:Array.from({length:10},(_,i)=>({type:'table',title:'办理进展'+i,columns:['事项','结果'],rows:Array.from({length:6},()=>['受理','已提交'])}))}}
 const seen=[],attempted=new Set()
 let active=0,peak=0
 const result=await editDraft(initial,input,{},async(system,text)=>{
  const {targets,outline,evidence}=JSON.parse(text)
  assert.equal(outline.length,10);assert.ok(evidence.length)
  active++;peak=Math.max(peak,active)
  await new Promise(resolve=>setImmediate(resolve))
  active--
  const first=targets[0].id
  if(first===1&&!attempted.has(first)){attempted.add(first);return answer([edit(99,'不得串段')])}
  assert.equal(targets.length%15,0)
  seen.push(...targets.map(t=>t.id))
  return answer([edit(first+3,'窗口受理')])
 },()=>{})
 assert.equal(peak,2)
 assert.equal(seen.length,300)
 assert.equal(new Set(seen).size,150)
 assert.equal(result.notes.filter(n=>n.startsWith('独立审校')).length,2)
 assert.ok(result.notes.some(n=>n.includes('分段核对 3 段，重试 1 次')))
 assert.ok(!JSON.stringify(result.draft).includes('不得串段'))
})
test('No partial section may survive a failed long report round',async()=>{
 const initial={deck:{slides:Array.from({length:12},()=>({type:'table',title:'办理进展',columns:['事项','结果'],rows:Array.from({length:5},()=>['受理','已提交'])}))}}
 const result=await editDraft(initial,input,{},async(_,text)=>{
  const id=JSON.parse(text).targets[0].id
  return id===1?answer([edit(1,'窗口办理进展')]):{ok:false,reason:'incomplete',detail:'max-tokens'}
 },()=>{})
 assert.deepEqual(result.draft,initial)
 assert.ok(result.notes.some(n=>n.includes('未完成双轮审校')))
 assert.ok(!result.notes.some(n=>n.startsWith('独立审校')))
})
test('A repetitive status column can be merged only when every row proves its contents',async()=>{
 const row={type:'table',title:'联调情况',columns:['环节','进展','状态'],rows:[['资料','完成数据接入','已接入'],['办公','完成客户端联调','已联调']]}
 for(const [s,keep] of [['完成客户端联调',false],['计划完成客户端联调',true],['完成客户端开发',true]]){
  const table=structuredClone(row);table.rows[1][1]=s
  const result=await editDraft({deck:{slides:[table]}},input,{},async()=>answer([]),()=>{})
  const slide=result.draft.deck.slides[0]
  assert.equal(slide.columns.length,keep?3:2)
  assert.ok(slide.rows.every(r=>r.length===slide.columns.length))
 }
})

test('Hold back only a secondary share tied to the very same unresolved base and business statement',async()=>{
 const line='服务费由渠道承担（约20%—35%）',issue='服务费由渠道承担（约20%-35%）的分母尚需核实'
 const initial={deck:{slides:[{type:'key-message',title:'费用安排',body:line,bullets:['合作方承担（约20%—35%）']}]}}
 const run=(request,content,concern,check=()=>{})=>editDraft(initial,{...input,request,evidence:[{content,digest:'a',partial:false}]},{},async()=>({ok:true,model:'test',text:JSON.stringify({edits:[],unresolved:[concern]})}),check)
 const r=await run('汇报',line,issue)
 assert.equal(r.draft.deck.slides[0].body,'服务费由渠道承担')
 assert.match(r.notes.join(''),/口径核对.*20%—35%/)
 assert.deepEqual(r.draft.deck.slides[0].bullets,initial.deck.slides[0].bullets)
 for(const args of [['保留全部比例',line,issue],['汇报',line,'数字有疑问'],['汇报',line,'其他人承担20%-35%的分母'],['汇报','占总额的'+line,issue],['汇报',line,issue,d=>{if(d.deck.slides[0].body!==line)throw Error()}]]){
  assert.deepEqual((await run(...args)).draft,initial)
 }
})
import { optionalShare } from '../src/uncertain-share.ts'
test('Secondary share in a clause retains other allocations and protects binding and scoped amounts',()=>{
 const source=['设备费用由渠道承担（约20%-35%）。'],issues=['设备费用由渠道承担（约20%—35%）的分母需核实。']
 const check=s=>optionalShare(s,'汇报',source,issues)?.text
 assert.equal(check('运费由公司结算；设备费用由渠道承担约20%—35%；安装按次结算。'),'运费由公司结算；设备费用由渠道承担；安装按次结算。')
 for(const s of ['设备费用由渠道承担约20%—30%','按合同约定设备费用由渠道承担约20%—35%','设备费用由渠道承担约20%—35%的费用','设备费用由渠道承担，其他费用由公司承担约20%—35%','设备费用由渠道承担约20%—35%；占总成本一成'])assert.equal(check(s),undefined)
})
test('quota exhaustion yields one clear incomplete review, no action retry',async()=>{
 let n=0
 const result=await editDraft(data,input,{},async()=>{n++;return {ok:false,reason:'quota'}},()=>{})
 assert.equal(n,1)
 assert.match(result.notes.join(' '),/余额不足/)
 assert.deepEqual(result.draft,data)
})
