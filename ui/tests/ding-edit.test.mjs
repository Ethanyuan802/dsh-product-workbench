import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const require=createRequire(import.meta.url)
const compiled={exports:{}}
const source=buildSync({
  entryPoints:[fileURLToPath(new URL('../ding-flow.jsx',import.meta.url))],
  bundle:true,write:false,platform:'browser',format:'cjs',external:['react'],loader:{'.css':'text'},
}).outputFiles[0].text
// Render the initial state only. The layout effect normally scrolls the host to the top.
new Function('module','require',source)(compiled,key=>key==='react'?{...React,useLayoutEffect:React.useEffect}:require(key))
const {DingFlow}=compiled.exports
const online={kind:'online',online:{name:'在线计划',available:true,tabs:['分工','排期']},tab:1}
const word={kind:'word',form:'计划.docx',formVersion:'v1',fileName:'计划.docx'}
const pending={location:'第 2 段',before:'原句',after:'新句',status:'pending'}
const review=result=>({mode:'review',result:{name:'计划',changes:[],unresolved:[],...result}})
function render(state,files=[],english=false) {
  const task={id:'task-1',kind:state.kind,taskTitle:state.fileName||'在线计划',hasOnlineUrl:state.kind==='online',
    sender:'王明',source:'协作小组',time:'2026-12-01 15:20'}
  const initial={task,tasks:[task],query:'计划',searched:'计划',instruction:'改第二段',excluded:[],...state}
  return renderToStaticMarkup(React.createElement(DingFlow,{initial,files,english,call:()=>assert.fail("Unexpected request during static render")})).replace(/<style>[\s\S]*?<\/style>/g,'')
}

test('File search, original and editor share one screen without draft, type picker or embedded preview',()=>{
  const html=render({...word,table:{rows:[{id:1,cells:{A:'旧预览内容'}}]},canGrid:true})
  for(const key of ['query','search','result','filename','open','edit','instruction'])assert.match(html,new RegExp('data-ding="'+key+'"'))
  assert.doesNotMatch(html,/data-ding="(?:kind|draft|text-only|extra|table|grid|table-draft)"|<table|旧预览内容/)
  for(const value of ['从钉钉找任务','计划.docx','王明','协作小组','15:20','修改并另存'])assert.ok(html.includes(value),value)
  const blocked=render({...word,instruction:' '})
  assert.match(blocked,/data-ding="edit"[^>]*disabled/)
  assert.match(blocked,/请写明修改位置和内容/)
})

test('A failed file lookup cannot substitute a same-name project file',()=>{
  const files=['docx','pptx','xlsx'].map(ext=>({path:'计划.'+ext,version:'local-version'}))
  for(const [kind,ext] of Object.entries({word:'docx',ppt:'pptx',excel:'xlsx'})){
    const html=render({kind,fileName:'计划.'+ext,sourceError:'原件无权限，请申请访问。'},files)
    assert.match(html,/原件无权限/)
    assert.match(html,/data-ding="edit"[^>]*disabled/)
    assert.doesNotMatch(html,/data-ding="local-form"|local-version/)
  }
})

test('Online documents can use a unique tab without prompting for a manual choice',()=>{
  const page=render({...online,tab:undefined,online:{name:'在线计划',available:true,tabs:['总览']}})
  assert.doesNotMatch(page,/data-ding="online-tab"|data-ding="confirm"/)
  assert.match(page,/查看修改/)
  assert.doesNotMatch(page,/data-ding="edit"[^>]*disabled/)
})

test('Review distinguishes single-use online approval from completed, failed and unknown writes',()=>{
  const token='not-in-markup'
  const before=render({...online,...review({token,changes:[pending],unresolved:['范围缺失']})})
  assert.match(before,/data-ding="confirm"/)
  assert.match(before,/排期”页签/)
  assert.doesNotMatch(before,/not-in-markup/)
  assert.match(before,/data-ding="unresolved"/)
  const statuses=['done','failed','unknown','conflict']
  const after=render({...online,...review({changes:statuses.map(status=>({...pending,status}))})})
  for(const status of statuses)assert.match(after,new RegExp('data-ding="change" data-status="'+status+'"'))
  assert.doesNotMatch(after,/data-ding="confirm"/)
  assert.doesNotMatch(render({...online,...review({changes:[pending]})}),/data-ding="confirm"/)
})

test('Saved local copies expose follow-up editing and preserve original and submitted values separately',()=>{
  const saved=render({...word,...review({copyToken:'copy-key',changes:[{...pending,status:'done',address:'C7'}]}),submitted:{C7:'交稿文字'}},[],true)
  assert.match(saved,/data-ding="open-copy"/)
  assert.match(saved,/data-ding="continue"/)
  assert.match(saved,/My submission/)
  assert.match(saved,/交稿文字/)
  assert.match(saved,/原句/)
  assert.match(saved,/新句/)
  assert.doesNotMatch(saved,/copy-key|data-ding="confirm"/)
})


test('Opening a row is separate from its edit disclosure, and Tencent has no edit control',()=>{
  const tasks=[
    {id:'one',kind:'word',title:'文件.docx',sender:'张宁',time:'2026-12-18 10:18',source:'研发组'},
    {id:'two',kind:'online',onlineProvider:'tencent',title:'文件',time:'2026-12-18 11:05',source:'文档'},
  ]
  const html=render({tasks,task:null,openedId:'two',openingError:'请检查默认浏览器。'})
  assert.equal(html.match(/data-ding="choose"/g)?.length,1)
  assert.equal(html.match(/data-ding="open"/g)?.length,2)
  assert.equal(html.match(/data-ding="filename"/g)?.length,2)
  assert.doesNotMatch(html,/data-ding="(?:open|filename)"[^>]*aria-expanded|data-ding="instruction"/)
  assert.match(html,/腾讯文档仅支持打开原件/)
  assert.match(html,/data-ding="open-error"[^>]*>请检查默认浏览器/)
})

test('Recent files separate visit and share times, suppress hidden rows and keep search available',()=>{
  const tasks=[
    {id:'one',kind:'excel',title:'计划.xlsx',sender:'张宁',time:'2026-12-18 10:18',source:'项目组',activity:'shared',sourceCount:2},
    {id:'two',kind:'online',title:'在线表',time:'2026-12-16 11:05',source:'钉钉文档',activity:'visited',documentOnly:true},
  ]
  const recent={query:'',searched:'',task:null,recent:true,tasks,partial:true,hints:['最近访问未完整返回。']}
  const html=render(recent)
  assert.equal(html.match(/data-ding="day"/g)?.length,2)
  for(const text of ['分享','我访问过','来自 2 个会话','最近访问未完整返回。','10:18','11:05'])assert.ok(html.includes(text),text)
  assert.doesNotMatch(html,/创建于|发送人未核实|data-ding="instruction"/)
  const hidden=render({...recent,hideRecent:true})
  assert.match(hidden,/显示近期文件/)
  assert.match(hidden,/data-ding="query"/)
  assert.doesNotMatch(hidden,/张宁|计划.xlsx|在线表|最近访问未完整返回/)
  const error=render({...recent,tasks:[],recentError:'暂时无法连接。'})
  assert.match(error,/data-ding="refresh-recent"/)
  assert.match(error,/暂时无法连接/)
})

test('Only the current completed edit can offer a return, never a previous copy or unverified online result',()=>{
  const receipt='da140ded-2575-4d68-af86-23ae437d4300'
  const done={...pending,status:'done'}
  const local={receipt,copyToken:'latest-copy',changes:[done]}
  const show=(state,result)=>render({...state,...review(result)})
  const positive=show(word,local)
  assert.match(positive,/发回钉钉/)
  assert.doesNotMatch(positive,/latest-copy|da140ded|data-ding="return-confirm"/)
  assert.match(show(online,{receipt,changes:[done]}),/通知原会话/)
  for(const result of [{...local,receipt:undefined},{...local,unresolved:['待补']},{...local,copyToken:undefined},
    {...local,changes:[done,{...done,status:'conflict'}]},{...local,changes:[]}]){
    assert.doesNotMatch(show({...word,copy:{token:'old-copy'}},result),/data-ding="return-preview"/)
  }
  for(const status of ['pending','unknown','failed','conflict']){
    assert.doesNotMatch(show(online,{receipt,changes:[done,{...pending,status}]}),/data-ding="return-preview"/)
  }
  const task={id:'remote',kind:'online',documentOnly:true,taskTitle:'钉钉文档'}
  assert.doesNotMatch(show({...online,task,tasks:[task]},{receipt,changes:[done]}),/data-ding="return-preview"/)
})
