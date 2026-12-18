import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {buildSync} from 'esbuild'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {apply} from '../../index.js'
import {apply as task} from '../../presets/task.js'
import {apply as material, materialInstructions} from '../../presets/material.js'
import {listExcelTemplates} from '../../office/src/excel-generate.ts'
import {loadPresentationCatalog} from '../../office/src/presentation-catalog.ts'
import {zh} from '../locales.js'
import {prepareTaskPrompt,launch} from '../workflows.js'
import {cases,selectCase,prepareBatch,checkRoute} from '../../tools/acceptance/eight.mjs'

const path = s => fileURLToPath(new URL(s,import.meta.url))
const catalog = await loadPresentationCatalog(path('../../office/assets/'),20*1024*1024)
const mods={exports:{}}
const source=buildSync({entryPoints:[path('../tasks.jsx')],bundle:true,write:false,format:'cjs',
  platform:'browser',external:['react'],loader:{'.css':'text'}}).outputFiles[0].text
new Function('module','require',source)(mods,createRequire(import.meta.url))
const t=key=>zh[key]
const html=renderToStaticMarkup(React.createElement(mods.exports.TaskRail,{t,start(){}}))
const cards = [...html.matchAll(/<button[^>]*class="product-pm-card"[^>]*data-pm-task="([^"]+)"/g)].map(m=>m[1])
const skills=new Map(),presets=new Map()
let register
await apply({
  skills:{register:s=>skills.set(s.name,s)},systemPrompt:{section(){}},effect:fn=>{register=fn},
  loader:{entries:()=>[{options:{id:'preset-standard',name:'@deepseek-ai/dsh-agent-preset',config:{plugins:[]}}}]},
  agentPresets:{register:p=>presets.set(p.id,p)},
})
for await(const _ of register()){}
const requests=cards.map(id=>({id,request:'请根据所附的业务资料整理这份材料。',files:[]}))
const jobs=prepareBatch(requests)
test('The eight main task cards form one complete batch, excluding the separate general link',()=>{
  assert.deepEqual(cards,cases.map(c=>c.id))
  assert.equal(cases.length,8)
  assert.match(zh['task-competition.format'],/^Excel/)
  assert.throws(()=>prepareBatch(requests.slice(1)))
  assert.throws(()=>prepareBatch([...requests.slice(1),requests.at(-1)]))
  assert.throws(()=>prepareBatch([...requests.slice(1),{...requests[0],id:'material-general-report'}]))
  assert.throws(()=>materialInstructions({id:'material-rd-acceptance',name:'研发项目验收汇报'}),/模板/)
  assert.equal(new Set(cases.map(c=>c.criteria.join())).size,8)
})
for(const job of jobs)test('UI → preset → skill → native tool (offline) '+job.task,async()=>{
  const c=selectCase(job.task)
  const workspace={path:'/offline',workspaceId:'w'}
  let preset,draft
  const ctx={
    layout:{beginNavigation:()=>new AbortController().signal},
    sessions:{
      create:async opts=>{preset=presets.get(opts.agentPreset);return 's'},
      list:{getSnapshot:()=>({byId:{s:{cwd:'/offline'}}})},
      retain:()=>({release(){}}),binding:()=>({sessionId:'s'}),
    },
    conversation:{input:{requestDraftInitialization:(_,opts)=>{draft=opts.prompt;return 'applied'}}},
    uiWorkspace:{openSession:id=>assert.equal(id,'s')},
  }
  await launch(ctx,workspace,job.task,prepareTaskPrompt(t,{scope:'input',draft:job.request}),new AbortController().signal)
  assert.equal(draft,job.request)
  assert.equal(preset.name,c.name)
  const plugin=preset.plugins.at(-1), kind=c.id.split('-')[0]
  assert.equal(plugin.name,'dsh-product-workbench/'+kind)
  assert.equal(plugin.config[kind+'Id'],c.id)
  const sections=[]
  ;(kind==='task'?task:material)({systemPrompt:{section:s=>sections.push(s.text({}))}},plugin.config)
  assert.ok(sections.join('').includes(c.skill))
  const skill=skills.get(c.skill)
  assert.ok(skill.content.includes(c.tool))
  if(c.format==='pptx'){
    assert.ok(skill.content.includes('office_preview_presentation'))
    assert.ok(!skill.content.includes('工作周报、月报先按'))
    assert.ok(!skill.content.includes('pm-report-v1'))
  }
  for(const id of c.templates){
    assert.ok(skill.content.includes(id))
    if(c.format==='pptx')assert.equal(catalog.list(id).tool,c.tool)
    else assert.ok(listExcelTemplates().some(t=>t.id===id))
  }
  const route={preset:preset.id,skill:skill.name,tool:c.tool,format:c.format,templateId:c.templates[0]}
  checkRoute(c.id,route)
  for(const bad of [{preset:'material-general-report'},{skill:'product-pm-general-report'},
      {tool:'office_create_presentation'},{format:'pdf'},{templateId:'pm-report-v1'}])
    assert.throws(()=>checkRoute(c.id,{...route,...bad}))
})

test('Offline grading guards keep missing evidence and low individual scores out of the pass set', async()=>{
  const {reviewCase}=await import('../../tools/acceptance/eight.mjs')
  const c=selectCase('task-competition')
  const evidence={preset:c.id,skill:c.skill,format:c.format,tool:c.tool,templateId:c.templates[0],
    direct:true,editable:true,artifactHash:'a'.repeat(64),session:'test',receipt:'fixture',
    search:true,openedOfficialPages:['first','second'],
    reviews:['one','two'].map(reviewer=>({reviewer,points:[20,20,20,20,10],basis:'fixture',usable:true}))}
  assert.throws(()=>reviewCase(c.id,{...evidence,direct:false}))
  assert.throws(()=>reviewCase(c.id,{...evidence,search:false}))
  assert.throws(()=>reviewCase(c.id,{...evidence,reviews:evidence.reviews.slice(1)}))
  assert.equal(reviewCase(c.id,evidence).passed,true)
  evidence.reviews[0].points[4]=9
  evidence.reviews[1].points[4]=20
  assert.deepEqual(reviewCase(c.id,evidence),{id:c.id,score:8.9,passed:false})
})
