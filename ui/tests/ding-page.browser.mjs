/**
 * Run with node ui/tests/ding-page.browser.mjs [case-filter].
 * PRODUCT_PM_PLAYWRIGHT, KNOWLEDGE_CHROMIUM and DING_UI_OUTPUT may override local paths.
 * Real Workbench → useFillFlow → createDeliveries. Only the remote RPC is simulated.
 * No account, workspace, model, storage, file sender or system opener is connected.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../../', import.meta.url))
const { chromium } = require(process.env.PRODUCT_PM_PLAYWRIGHT || 'playwright')
const out = resolve(process.env.DING_UI_OUTPUT || join(root, 'test-output/ding-ui'))
mkdirSync(out, { recursive:true })
const digest = value => createHash('sha256').update(value).digest('hex')
const save = (name, data) => writeFileSync(join(out, name+'.json'), JSON.stringify(data, null, 2)+'\n')
const {outputFiles, metafile} = await build({
  stdin:{resolveDir:root, loader:'jsx', contents:`
    import * as React from 'react'
    import { createRoot } from 'react-dom/client'
    import { Workbench } from './ui/branding.jsx'
    import { createDeliveries } from './ui/deliveries.js'
    import { zh, en } from './ui/locales.js'
    const workspace={title:'协作试点',path:'/test/project',workspaceId:'test',sessionIds:['s']}
    const host={items:[workspace],phase:'ready',state:'idle',archivedSessionIds:[],pinnedSessionIds:[]}
    const sessions={byId:{s:{id:'s',cwd:workspace.path,blank:false,updatedAt:1}},phase:'ready'}
    const service=createDeliveries({
      workspaces:{list:{getSnapshot:()=>host}},
      sessions:{list:{getSnapshot:()=>sessions},using:async(id,opts,run)=>run()},
      remote:{
        workspaceFiles:{list:async()=>({ok:true,value:{path:'.',entries:[]}})},
        productPmKnowledge:{fillAction:async(id,payload)=>{
          const {action,input,base}=JSON.parse(payload)
          if(id!=='s'||base!==workspace.path) throw Error('workspace mismatch')
          const value=await window.respond(action,input)
          return {ok:true,value:JSON.stringify(value)}
        }},
      }
    })
    const t=key=>(window.testEnglish?en:zh)[key]||('MISSING '+key)
    createRoot(document.querySelector('#app')).render(<Workbench
      t={t} useRemoteAccess={()=>true} useWorkspaces={fn=>fn(host)}
      useWorkspaceAccess={()=>true} useSessions={fn=>fn(sessions)} useSessionAccess={()=>true}
      service={service} remember={{opened:new Map()}} />)
  `}, bundle:true, write:false, format:'iife', platform:'browser', metafile:true,
  loader:{'.css':'text','.png':'dataurl'}, absWorkingDir:root,
})
const bundle=outputFiles[0].text
const inputs=Object.keys(metafile.inputs).filter(f=>f.startsWith('ui/')||f==='package.json')
for(const file of ['ui/branding.jsx','ui/ding-flow.jsx','ui/ding-task.jsx','ui/ding-result.jsx','ui/ding-return.jsx','ui/deliveries.js']) assert(inputs.includes(file))
const manifest={
  version:require('../../package.json').version, bundle:digest(bundle),
  test:digest(readFileSync(fileURLToPath(import.meta.url))),
  inputs:Object.fromEntries(inputs.map(f=>[f,digest(readFileSync(join(root,f)))])),
}
const cases=[
  [1050,'excel','legacy-host'],[380,'online','malformed-host'],
  [1280,'excel','copy'],[360,'excel','copy'],[920,'word','evidence-held'],
  [750,'ppt','copy','en'],[1024,'word','multiple'],[520,'word','open-error'],
  [400,'word','no-permission'],[840,'word','save-error'],[990,'word','slow-open'],
  [1120,'online','named-tab'],[320,'online','single-tab'],[600,'online','ambiguous'],
  [890,'online','double'],[990,'online','conflict'],[720,'online','unknown'],
  [510,'online','stale'],[760,'online','readonly'],[840,'online','text'],
  [850,'online','tencent'],[960,'online','cancel'],[880,'online','document-only'],
  [1060,'word','stale-file'],[640,'online','requery'],[1200,'excel','sheet-ambiguity'],[810,'word','reopen'],
  [700,'word','history'],[890,'online','revised'],[740,'ppt','continue'],[450,'online','long'],
  [790,'online','partial-directory'],[910,'online','business-id'],[550,'online','manual-sheet'],
  [420,'excel','empty'],[1010,'word','auth'],[620,'ppt','partial'],[1100,'word','timeout'],
  ...[320,360,640,780,1024,1280].map(width=>[width,'excel','recent-list']),
  [360,'ppt','recent-partial'],[720,'word','recent-retry'],[650,'word','recent-late'],
  [440,'word','recent-legacy'],[1024,'word','recent-empty'],[850,'word','recent-clear'],
  [360,'word','same-name'],[950,'online','keep-review'],[1040,'word','keep-copy'],
  [480,'word','other-open-error'],[640,'excel','independent-open'],[700,'online','independent-open'],
  [360,'excel','send-group'],[1024,'word','send-private'],[320,'ppt','send-multiple'],
  [780,'ppt','send-cancel'],[580,'excel','send-double'],[680,'word','send-unknown'],
  [640,'word','send-failed'],[510,'ppt','send-lost'],[970,'word','send-blocked'],
  [1024,'word','send-no-source'],[650,'word','send-unresolved'],[360,'word','send-stale'],
  [920,'ppt','send-latest'],[320,'online','send-link'],[740,'online','send-source-empty'],
  [740,'online','send-conflict'],[880,'online','send-document-only'],
  [360,'word','versions'],[810,'online','draft-key'],[480,'online','draft-new-version'],
  [520,'word','send-expired'],[480,'word','send-ambiguous'],[710,'online','send-wrong-link'],
  [320,'word','recent-hidden'],[600,'word','recent-hints'],[420,'word','open-late'],[520,'ppt','send-preview-cancel'],
].map(([width,kind,mode,lang='zh'])=>({width,height:width<=420?690:780,kind,mode,lang,
  name:[width,kind,mode].join('-')}))

// Synthetic data intentionally use file, sender and notice fields with independent values.
function installFixture({kind,mode,lang}) {
  window.testEnglish=lang==='en'
  document.documentElement.lang=lang
  document.body.toggleAttribute('data-ds-dark-theme',lang==='en')
  const names={
    excel:'产品协作与交付管理组-跨部门研发项目阶段性成果自查表10月16日.xlsx',
    word:'试点项目中期检查.docx',ppt:'试点项目中期检查.pptx',online:'产品意见与问题反馈',
  }
  const documentOnly=['document-only','send-document-only'].includes(mode)
  const returning=mode.startsWith('send-')
  const task=(k,i)=>({
    id:'target-'+i,kind:k,kinds:[k],taskTitle:names[k],title:names[k],attachmentNames:k==='online'?[]:[names[k]],
    sender:documentOnly?'':'林明',time:'2026-10-16 13:40',source:documentOnly?'钉钉文档':'试点联调小组',
    reason:'试点项目通知关联',text:'更新当前进展。',hasOnlineUrl:k==='online',documentOnly,
    onlineProvider:k==='online'?(mode==='tencent'?'tencent':'ding'):undefined,candidate:mode==='multiple',onlineType:k!=='online'?undefined:mode==='text'?'adoc':mode==='long'?'axls':'able',
    events:[{kind:'return',time:'2026-10-17 10:20'}],
  })
  const items=[task(kind,0)]
  if(['multiple','stale-file','same-name','keep-review','keep-copy','other-open-error','open-late'].includes(mode)){
    items.push(task('ppt',1),{...task('word',2),time:'2026-10-16 13:41'})
  }
  // Use calendar dates relative to the isolated page so the labels work across month boundaries.
  const ago=(days,time)=>{
    const date=new Date()
    date.setDate(date.getDate()-days)
    return date.toLocaleDateString('sv-SE')+' '+time
  }
  const recent=[
    {...task('excel',10),activity:'shared',time:ago(0,'09:35'),sourceCount:2},
    {...task('online',11),activity:'visited',time:ago(1,'18:42'),source:'钉钉文档',documentOnly:true,sender:'',sourceCount:0},
    {...task('ppt',12),activity:'shared',time:ago(3,'12:13'),sourceCount:1},
  ]
  const locations=kind==='word'||mode==='text'?['第 2 段','第 3 段']:kind==='ppt'?['第 3 页 · 联调情况','第 4 页 · 验收状态']:
    kind==='excel'?[mode==='sheet-ambiguity'?'跟踪 · C7':'进展 · C7',mode==='sheet-ambiguity'?'跟踪 · D7':'进展 · D7']:
    mode==='long'?['联调明细 · C7','联调明细 · D7']:['联调明细 · 第 7 条 · 进展','联调明细 · 第 7 条 · 验收状态']
  const changes=[{location:locations[0],address:'C7',before:'联调中',after:'联调完成'},
    {location:locations[1],address:'D7',before:'待检查',after:'等待验收'}]
  if(mode==='evidence-held')changes.pop()
  if(mode==='long')for(let i=0;i<8;i++)changes.push({location:'联调明细 · C'+(i+8),before:'检查中',after:'已完成联合测试，等待负责人复核。'})
  const unresolved=mode==='evidence-held'||(returning&&mode!=='send-unresolved')?[]:['验收日期未提供，请补充具体日期。']
  const ticket=n=>returning&&mode!=='send-no-source'?{receipt:'11111111-2222-4333-8444-55555555555'+n}:{}
  const copyName=n=>'修改副本_'+(n===1?'':n+'_')+names[kind]
  const sources=[
    {id:'aaaa1111-2222-4333-b444-555555555551',type:'group',name:'试点联调小组',source:'林明 · 2026-10-16 13:40'},
    {id:'aaaa1111-2222-4333-b444-555555555552',type:'group',name:'产品评审小组',source:'顾文 · 2026-10-17 11:13'},
    {id:'aaaa1111-2222-4333-b444-555555555553',type:'private',name:'林明',source:'林明 · 2026-10-16 13:40'},
  ]
  window.calls=[]
  window.held={}
  window.unexpected=[]
  window.respond=async(op,input)=>{
    window.calls.push({op,input})
    const n=window.calls.filter(row=>row.op===op).length
    const name=names[input.kind||kind]
    if(op==='omniRecent'){
      if(mode==='recent-late')await new Promise(done=>window.held.recent=done)
      if(mode==='recent-retry'&&n===1)return {error:'ding-timeout'}
      if(mode==='recent-legacy')return {term:'近期文件',items:[{id:'legacy',title:'审批通知'}]}
      const partial=mode==='recent-partial'||mode==='recent-hints'
      const hints=partial?['最近访问暂未返回，请重试。']:[]
      if(mode==='recent-hints')hints.push('附件结果不完整。','近期链接可能遗漏。')
      return {term:'近期文件',recent:true,items:mode==='recent-empty'?[]:partial?recent.slice(0,1):[recent[2],recent[0],recent[1]],
        hints,partial}
    }
    if(op==='omniSearch'){
      // Pre-file host returns notice cards including approvals and truncated Markdown.
      if(mode==='legacy-host'&&n===1)return {term:input.query,partial:false,items:[
        {id:'legacy-a',kind:'unknown',title:'审批通知',taskTitle:'审批通知',text:'有一项审批待处理。'},
        {id:'legacy-b',kind:'excel',title:'**[请填报试点项目](',taskTitle:'**[请填报试点项目](',attachmentNames:[]},
      ]}
      if(mode==='legacy-host'&&n===2)return {term:input.query,partial:false,items:[]}
      if(mode==='malformed-host'&&n<=3)return {term:input.query,partial:false,hints:[],items:
        n===1?[...items,{...items[0],id:'broken',hasOnlineUrl:false}]:
        n===2?[{...task('word',1),attachmentNames:[]}]:[{...task('word',2),sender:undefined}]}
      if(n===1&&mode==='auth')return {error:'ding-auth'}
      if(n===1&&mode==='timeout')return {error:'ding-timeout'}
      if(mode.startsWith('draft-'))return {term:input.query,items:[{
        ...items[0],id:n===1?'target-0':'target-9',draftKey:mode==='draft-new-version'&&n>1?'different':'stable',
      }],partial:false,hints:[]}
      return {items:n===1&&mode==='empty'?[]:items,term:input.query,partial:mode==='partial',
        hints:mode==='partial'?['在线文档查询超时，请重试。']:[]}
    }
    if(op==='omniEvidence'){
      if(mode==='evidence-held')await new Promise(done=>window.held.evidence=done)
      if(mode==='history'&&!input.readHistory)return {evidenceId:'metadata',items:[],metadata:[{name:'试点实施方案.docx',date:'2026-11-01'}]}
      return {evidenceId:'e',items:[
        {key:'history',kind:'history',name:'试点实施方案.docx',date:'2026-11-01',text:'计划联调。'},
        {key:'update',kind:'progress',name:'本月进展',date:'2026-11-16',text:'联调完成。'},
      ]}
    }
    if(op==='omniForms'||op==='omniAttachments'){
      if(['stale-file','open-late'].includes(mode)&&n===1)await new Promise(done=>window.held.first=done)
      if(mode==='no-permission'&&n===1)return {error:'ding-attachment'}
      if(mode==='versions'){
        const forms=['a','b'].map((key,i)=>({name,key,date:'2026-10-16 13:40',size:1245+i}))
        return {forms,discoveryId:'group',...(input.formKey?{template:{name,path:name,version:'ding:'+input.formKey}}:{})}
      }
      return {forms:[{name,key:'a',date:'2026-10-16 13:40',size:1245}],discoveryId:'group',
        template:{name,path:name,version:'ding:'+input.notificationId}}
    }
    if(op==='omniTable')return {sheets:mode==='sheet-ambiguity'?['进展','跟踪']:['进展'],topics:['试点项目']}
    if(op==='omniOnline'){
      if(mode==='tencent'||mode==='readonly')return {name,tabs:[],available:false,
        reason:mode==='tencent'?'腾讯文档仅支持打开原件。':'没有编辑权限，请申请权限后重试。'}
      if(mode==='text')return {name,tabs:[],available:true}
      if(mode==='partial-directory'&&input.tab==null)return {name,tabs:['联调明细'],available:false,tab:null,reason:'页签列表不完整，请指定页签。'}
      if(mode==='business-id')return {name,tabs:['联调明细'],tab:0,available:false,reason:'请提供业务编号。'}
      const tabs=['named-tab','ambiguous','manual-sheet'].includes(mode)?['概览','联调明细']:['联调明细']
      const tab=input.tab??(tabs.length===1?0:input.instruction?.includes('联调明细')?1:undefined)
      return {name,tabs,tab,available:tab!=null,reason:tab==null?'请选择页签。':''}
    }
    if(op==='omniOpen'){
      if(['open-error','other-open-error'].includes(mode)&&n===1)return {error:'OPEN_FAILED'}
      if(mode==='slow-open'&&n===1)await new Promise(done=>window.held.open=done)
      return {name,opened:true}
    }
    if(op==='omniEdit'){
      if(mode==='sheet-ambiguity'&&!input.sheet)return {name,sheets:['进展','跟踪'],changes:[],unresolved:['请选择工作表。']}
      if(mode==='save-error'&&n===1)return {error:'SAVE_FAILED'}
      const tabs=['named-tab','ambiguous','manual-sheet'].includes(mode)?['概览','联调明细']:mode==='text'?[]:['联调明细']
      const tab=input.tab??(tabs.length===1?0:input.instruction?.includes('联调明细')?1:undefined)
      if(mode==='partial-directory'&&input.tab==null)return {name,tabs,tab:null,changes:[],unresolved:['可用目录不完整，请明确选择目标页签。']}
      if(mode==='business-id'&&!input.instruction.includes('DEMO-007'))return {name,tabs,tab:0,changes:[],unresolved:['请提供业务编号。']}
      if(mode==='ambiguous'&&tab==null)return {name,tabs,changes:[],unresolved:['请指定要更新的页签。']}
      const result=kind==='online'?{name,tab,tabs,token:'private-confirm-'+n}
        :{name:copyName(n),copyToken:'private-copy-'+n,...ticket(n),...(kind==='excel'?{comparison:'private-compare',compareColumns:{title:'C',body:'D'}}:{})}
      if(mode==='continue'&&n===2){
        return {...result,unresolved:[],changes:[{location:locations[0],before:'联调完成',after:'已联调',status:'done'}]}
      }
      if(mode==='revised'&&n===2)changes[1].after='即将验收'
      return {...result,unresolved,changes:changes.map(row=>({...row,status:kind==='online'?'pending':'done'}))}
    }
    if(op==='compare')return {rows:[{id:7,title:'本人已提交的进展',body:'本人已提交的状态'}]}
    if(op==='omniConfirm'){
      if(mode==='unknown')return {error:'BUSY'}
      if(mode==='stale')return {error:'STALE_CHANGE'}
      if(mode==='double')await new Promise(done=>window.held.write=done)
      return {name,unresolved,...ticket(n),changes:changes.map((row,i)=>({...row,status:['conflict','send-conflict'].includes(mode)&&i===0?'conflict':'done'}))}
    }
    if(op==='omniReturnPreview'){
      if(mode==='send-preview-cancel')await new Promise(done=>window.held.preview=done)
      if(mode==='send-blocked')return {status:'blocked',message:'原账号已切换，请重新核对。'}
      const online=kind==='online'
      const selected=mode==='send-ambiguous'?[sources[0],{...sources[0],id:sources[1].id}]:
        mode==='send-multiple'?sources.slice(0,2):mode==='send-private'?[sources[2]]:
        mode==='send-source-empty'?[]:[sources[0]]
      return {token:'cccc1111-2222-4333-b444-55555555555'+n,account:'赵林 · 试点组织',sources:selected,
        version:'第 '+(mode==='send-latest'?2:1)+' 版',expiresAt:Date.now()+(mode==='send-expired'?-1000:120000),kind:online?'online':'local',
        fileName:online?name:mode==='send-stale'?'前一次修改稿.docx':copyName(mode==='send-latest'?2:1),
        ...(online?{link:mode==='send-wrong-link'?'https://dingtalk.com.example.invalid/file':'https://alidocs.dingtalk.com/i/nodes/MockTest123456'}:{})}
    }
    if(op==='omniReturnConfirm'){
      if(mode==='send-double')await new Promise(done=>window.held.send=done)
      if(mode==='send-lost')return {error:'TIMEOUT'}
      if(mode==='send-unknown')return {status:'unknown',message:'回执不明，请查询发送状态。'}
      if(mode==='send-failed')return {status:'failed',message:'发送失败，请在钉钉中核实。'}
      return {status:'sent',message:'已核实原会话的发送回执。'}
    }
    if(op==='omniReturnStatus')return n===1?{status:'checking',message:'仍在查回执。'}:{status:'sent',message:'已核实原会话的发送回执。'}
    window.unexpected.push(op)
    throw Error('Unexpected '+op)
  }
}

const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser=await chromium.launch({headless:true,
  executablePath:process.env.KNOWLEDGE_CHROMIUM || (existsSync(chrome)?chrome:undefined),
  args:['--disable-background-networking','--disable-component-update','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']})
manifest.browser=browser.version()
const results=[]
const filter=process.argv[2]?new RegExp(process.argv[2]):null
if(!filter)save('build',manifest)
try{
  for(const c of cases.filter(row=>!filter||filter.test(row.name))){
    const {width,height,lang,name}=c
    const page=await browser.newPage({viewport:{width,height},offline:true,serviceWorkers:'block',acceptDownloads:false,
      timezoneId:'Asia/Shanghai',locale:lang==='en'?'en-US':'zh-CN'})
    page.setDefaultTimeout(2600)
    const errors=[],shots=[]
    page.on('pageerror',err=>errors.push(String(err)))
    page.on('console',msg=>{if(msg.type()==='error'||msg.type()==='warning')errors.push(msg.text())})
    page.on('popup',popup=>{errors.push('Unexpected popup');void popup.close()})
    page.on('download',()=>errors.push('Unexpected download'))
    page.on('websocket',()=>errors.push('Unexpected websocket'))
    await page.context().route('**/*',route=>{errors.push('Blocked network request');return route.abort()})
    try{
      await page.setContent('<!doctype html><meta charset="utf-8"><style>body{margin:0;--dsh-frame-top-clearance:42px}#app{height:100vh;display:flex;flex-direction:column}</style><div id="app"></div>')
      await page.evaluate(installFixture,c)
      await page.addScriptTag({content:bundle})
      await scenario(page,c,shots)
      assert.deepEqual(errors,[])
      assert.deepEqual(await page.evaluate(()=>window.unexpected),[])
      const counts=await page.evaluate(()=>window.calls.reduce((r,{op})=>({...r,[op]:(r[op]||0)+1}),{}))
      const confirm=['send-group','send-private','send-multiple','send-double','send-unknown','send-lost','send-failed','send-link','send-latest'].includes(c.mode)
      assert.equal(counts.omniReturnConfirm||0,confirm?1:0)
      assert.equal(counts.omniReturnStatus||0,['send-unknown','send-lost'].includes(c.mode)?2:0)
      results.push({name,pass:true,counts,shots})
      console.log(name,'PASS')
    }catch(error){
      const reason=[String(error.stack).split('\n').slice(0,7).join('\n'),...errors].join('\n')
      console.error(name,reason)
      results.push({name,pass:false,reason,shots})
      await page.screenshot({path:join(out,name+'-fail.png')})
      process.exitCode=1
    }finally{await page.close()}
  }
  assert(results.length,'Filter matched no tests')
}finally{
  await browser.close()
  if(!filter)save('results',{scope:'隔离浏览器运行工作台源码。近期、搜索、原件、编辑、在线写入、发回及回执均模拟，未连接账号或日用客户端。',build:manifest.bundle,total:results.length,passed:results.filter(r=>r.pass).length,results})
}

async function scenario(p,c,shots){
  const {kind,mode,lang,name}=c
  const en=lang==='en', online=kind==='online'
  const returning=mode.startsWith('send-')
  const multi=['multiple','stale-file','same-name','keep-review','keep-copy','other-open-error','open-late'].includes(mode)
  const q=(id,s='')=>p.locator('[data-ding="'+id+'"]'+s)
  const row=(i,id)=>q('result').nth(i).locator('[data-ding="'+id+'"]')
  const calls=op=>p.evaluate(op=>window.calls.filter(row=>row.op===op).map(row=>row.input),op)
  const waitCall=(op,n=1)=>p.waitForFunction(([op,n])=>window.calls.filter(row=>row.op===op).length>=n,[op,n])
  const frame=()=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  const visible=async id=>{
    await frame()
    const info=await q(id).first().evaluate(el=>{
      const b=el.getBoundingClientRect()
      return {shown:b.top>=0&&b.bottom<=innerHeight&&b.left>=0&&b.right<=innerWidth&&el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)),top:b.top,bottom:b.bottom,height:innerHeight}
    })
    assert(info.shown, id+' clipped or covered '+JSON.stringify(info))
  }
  const shot=async stage=>{
    await frame()
    const layout=await p.evaluate(()=>{
      const main=document.querySelector('main'),width=main.clientWidth
      const controls=[...document.querySelectorAll('button,textarea,select,input,summary')].filter(el=>el.offsetWidth>0)
      const clipped=controls.filter(el=>{const b=el.getBoundingClientRect();return b.left< -1||b.right>innerWidth+1}).map(el=>el.dataset.ding||el.className)
      const labels=[...document.querySelectorAll('button,h1,h2,h3,p,dialog,[data-ding=return-dialog]')].filter(el=>el.offsetWidth>0&&el.scrollWidth>el.clientWidth+2&&getComputedStyle(el).overflowX==='visible').map(el=>el.dataset.ding||el.className)
      return {width,height:main.clientHeight,overflow:Math.max(main.scrollWidth-width,document.documentElement.scrollWidth-innerWidth),clipped,labels}
    })
    shots.push({stage,...layout})
    await p.screenshot({path:join(out,name+'-'+stage+'.png'),animations:'disabled'})
    assert(layout.overflow<=1,JSON.stringify(layout))
    assert.deepEqual([...layout.clipped,...layout.labels],[])
    assert.equal(await p.locator('.pm-dt table,.dt-preview,[data-ding="grid"],[data-ding="kind"],[data-ding="draft"],[data-ding="extra"],[data-ding="text-only"]').count(),0)
    assert.doesNotMatch(await p.locator('main').innerText(),/MISSING |查看任务草稿|粘贴在线文档内容/)
    assert.doesNotMatch(await p.locator('body').innerHTML(),/private-(copy|confirm|compare)|11111111-2222-4333-8444|cccc1111-2222-4333-b444/)
  }
  const home=p.locator('.ph-find').first()
  await home.waitFor()
  if(!en)assert.equal((await home.innerText()).trim(),'从钉钉找任务')
  if(c.width===320)await shot('home')
  await home.click()
  await q('query').waitFor()
  await waitCall('omniRecent')
  assert.deepEqual(await calls('omniRecent'),[{}])
  assert.equal(await q('days').isVisible(),false)
  assert(await q('search').isDisabled())
  if(mode==='recent-list'){
    await q('recent').waitFor()
    await q('filename').nth(2).waitFor()
    assert.equal(await q('result').count(),3)
    assert.match(await q('recent').innerText(),/近期文件\s*近\s*7\s*天/)
    const days=await q('day').allInnerTexts()
    assert.deepEqual(days.slice(0,2),['今天','昨天'])
    assert.match(days[2],/\d{1,2}\s*月\s*\d{1,2}\s*日/)
    assert.match(await row(0,'source-count').innerText(),/2 个会话/)
    assert.match(await q('result').first().innerText(),/分享/)
    assert.match(await q('result').nth(1).innerText(),/访问/)
    assert.doesNotMatch(await q('result').nth(1).innerText(),/更新|创建|发送人未核实/)
    assert.equal(await row(1,'sender').count(),0)
    assert.deepEqual(await p.evaluate(()=>window.calls.map(c=>c.op)),['omniRecent'])
    await shot('recent')
    await q('toggle-recent').click()
    assert.equal(await q('result').first().isVisible(),false)
    assert(await q('query').isEnabled())
    await q('toggle-recent').click()
    await row(0,'choose').click()
    await q('instruction').waitFor()
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.ding),'instruction')
    assert.deepEqual(await calls('omniOpen'),[])
    await q('instruction').fill('把“联调中”替换为“联调完成”')
    await q('edit',':enabled').waitFor()
    await visible('edit')
    await shot('recent-edit')
    await row(1,'open').click()
    await waitCall('omniOpen')
    assert.equal((await calls('omniOpen'))[0].notificationId,'target-11')
    assert.deepEqual(await calls('omniOnline'),[])
    assert.equal(await row(0,'instruction').inputValue(),'把“联调中”替换为“联调完成”')
    assert.equal((await calls('omniRecent')).length,1)
    return
  }
  if(mode==='recent-retry'){
    await q('refresh-recent').waitFor()
    assert.match(await q('root').innerText(),/超时/)
    assert.equal(await q('result').count(),0)
    await shot('retry')
    await q('refresh-recent').click()
    await waitCall('omniRecent',2)
    await q('filename').nth(2).waitFor()
    assert.equal((await calls('omniRecent')).length,2)
    return
  }
  if(mode==='recent-partial'||mode==='recent-hints'){
    await q('filename').first().waitFor()
    assert.equal(await q('result').count(),1)
    assert.match(await q('root').innerText(),/最近访问暂未返回/)
    if(mode==='recent-hints'){
      assert.doesNotMatch(await q('hints').innerText(),/附件结果不完整|近期链接可能遗漏/)
      assert.match(await q('hint-details').innerText(),/另\s*2\s*条/)
      await q('hint-details').click()
      assert.match(await q('hints').innerText(),/附件结果不完整/)
      assert.match(await q('hints').innerText(),/近期链接可能遗漏/)
    }
    await shot('partial')
  }
  if(mode==='recent-hidden'){
    await q('filename').nth(2).waitFor()
    await q('toggle-recent').click()
    assert.equal(await q('result').count(),0)
    await q('query').fill('清空未提交的关键词')
    await q('query').fill('')
    assert.equal(await q('result').count(),0)
    assert.equal(await q('toggle-recent').getAttribute('aria-expanded'),'false')
  }
  if(mode==='recent-legacy'){
    await p.getByText(/完全退出 DeepSeek Harness/).first().waitFor()
    assert.doesNotMatch(await q('root').innerText(),/审批通知/)
    assert.equal(await q('result').count(),0)
    await shot('legacy')
  }
  if(mode==='recent-empty'){
    await p.getByText(/暂无|没有|未找到|未发现/).first().waitFor()
    assert.equal(await q('result').count(),0)
    await shot('empty')
  }
  if(mode==='recent-clear'){
    await row(0,'choose').click()
    await q('instruction').fill('近期文件的修改要求')
    await row(0,'choose').click()
    assert.equal(await q('instruction').count(),0)
  }
  if(mode==='partial'){
    await q('more').click()
    await q('days').selectOption('30')
    await q('more').click()
  }
  const query='试点项目'
  await q('query').fill(query)
  await q('query').press('Enter')
  await waitCall('omniSearch')
  assert.equal((await calls('omniSearch'))[0].query,query)
  if(mode==='partial')assert.equal((await calls('omniSearch'))[0].days,30)
  if(['legacy-host','malformed-host'].includes(mode)){
    const count=mode==='legacy-host'?2:3
    for(let i=1;i<=count;i++){
      const alert=p.getByRole('alert')
      await alert.waitFor()
      assert.match(await alert.innerText(),/保存工作.*完全退出 DeepSeek Harness.*重新打开.*再查找.*仅刷新页面/)
      assert.doesNotMatch(await p.locator('main').innerText(),/审批通知|请填报试点项目|发送人未核实|未找到可定位/)
      for(const id of ['result','filename','open','instruction','edit','confirm'])assert.equal(await q(id).count(),0)
      assert.equal(await q('query').inputValue(),query)
      assert.deepEqual(await p.evaluate(()=>window.calls.map(c=>c.op)),['omniRecent',...Array(i).fill('omniSearch')])
      await shot('blocked-'+i)
      await q('search').click()
      await waitCall('omniSearch',i+1)
    }
    // The matching host returns real file-shaped results after recovery.
    await q('filename').first().waitFor()
    assert.equal(await p.getByRole('alert').count(),0)
    assert.equal(await q('result').count(),1)
    assert.match(await q('result').first().innerText(),/林明/)
    assert.deepEqual(await calls('omniOpen'),[])
    await shot('recovered')
    return
  }
  if(['auth','timeout','empty'].includes(mode)){
    const expected={auth:/登录|授权/,timeout:/超时/,empty:/未找到|没找到|没有找到|未搜到/}[mode]
    await p.getByText(expected).first().waitFor()
    assert.equal(await q('result').count(),0)
    await shot(mode)
    await q('search').click()
    await waitCall('omniSearch',2)
  }
  await q('filename').first().waitFor()
  assert.equal(await q('result').count(),multi?3:1)
  assert.deepEqual(await calls('omniOpen'),[])
  assert.deepEqual(await calls('omniEdit'),[])
  if(mode==='recent-late'){
    await row(0,'choose').click()
    await q('instruction').fill('正在编辑搜索结果')
    await p.evaluate(()=>window.held.recent())
    await frame()
    assert.equal(await q('result').count(),1)
    assert.equal(await q('instruction').inputValue(),'正在编辑搜索结果')
    assert.match(await row(0,'filename').innerText(),/\.docx$/)
    assert.equal(await q('query').inputValue(),query)
    await shot('late')
    return
  }
  if(mode==='recent-clear'){
    await row(0,'choose').click()
    assert.equal(await q('instruction').inputValue(),'')
    await q('instruction').fill('搜索文件的修改要求')
    await q('clear').click()
    assert.equal(await q('query').inputValue(),'')
    await q('filename').nth(2).waitFor()
    assert.equal(await q('result').count(),3)
    await row(0,'choose').click()
    assert.equal(await q('instruction').inputValue(),'近期文件的修改要求')
    assert.deepEqual(await calls('omniRecent'),[{}])
    assert.deepEqual(await calls('omniOpen'),[])
    await shot('cleared')
    return
  }
  if(mode==='recent-hidden'){
    assert.equal(await q('result').count(),1)
    await q('clear').click()
    assert.equal(await q('query').inputValue(),'')
    assert.equal(await q('result').count(),0)
    assert.equal(await q('toggle-recent').getAttribute('aria-expanded'),'false')
    await shot('hidden')
    await q('toggle-recent').click()
    assert.equal(await q('result').count(),3)
    assert.deepEqual(await calls('omniRecent'),[{}])
    return
  }
  if(mode.startsWith('recent-')){
    assert.equal(await q('result').count(),1)
    assert.equal(await q('recent').isVisible(),false)
    assert.doesNotMatch(await q('root').innerText(),/审批通知|最近访问暂未返回|完全退出 DeepSeek Harness/)
    return
  }
  if(mode==='partial')assert.match(await p.locator('main').innerText(),/在线文档查询超时/)
  if(!mode.endsWith('document-only'))assert.match(await q('result').first().innerText(),/林明/)
  assert.doesNotMatch(await q('filename').first().innerText(),/林明/)
  if(mode==='multiple'||c.width===1280)await shot('results')
  const instruction=(mode==='named-tab'?'在联调明细中，':mode==='business-id'?'仅限业务编号 DEMO-007，':'')+'把“联调中”替换为“联调完成”'+
    (mode==='evidence-held'?'。':'，把“待检查”替换为“等待验收”，补充验收日期。')+
    (mode==='long'?'把 C8 到 C15 的“检查中”改为“已完成联合测试，等待负责人复核。”':'')
  if(mode==='open-late'){
    await row(0,'filename').click()
    await waitCall('omniAttachments')
    await row(2,'open').click()
    await waitCall('omniOpen')
    await p.evaluate(()=>window.held.first())
    await frame()
    assert.equal(await q('instruction').count(),0)
    assert.deepEqual(await calls('omniEvidence'),[])
    const opens=await calls('omniOpen')
    assert.equal(opens.length,1)
    assert.equal(opens[0].notificationId,'target-2')
    assert.equal(opens[0].formVersion,'ding:target-2')
    await shot('no-stale-open')
    return
  }
  if(mode==='tencent'||mode==='independent-open'){
    await q('filename').first().click()
    await waitCall('omniOpen')
    assert.equal(await q('original').count(),0)
    assert.equal(await q('instruction').count(),0)
    assert.equal(await q('edit').count(),0)
    if(mode==='tencent'){
      assert.match(await q('result').first().innerText(),/腾讯文档/)
      assert.equal(await q('choose').count(),0)
    }
    await q('open').first().click()
    await waitCall('omniOpen',2)
    for(const call of await calls('omniOpen')){
      assert.equal(call.notificationId,'target-0')
      assert.equal(call.copyToken,undefined)
      if(!online)assert.equal(call.formVersion,'ding:target-0')
    }
    for(const op of ['omniEdit','omniOnline','omniEvidence','omniTable'])assert.deepEqual(await calls(op),[])
    assert.equal(await q('instruction').count(),0)
    await shot('open-only')
    return
  }
  await q('choose').first().click()
  await q('instruction').waitFor()
  await frame()
  assert.equal(await p.evaluate(()=>document.activeElement.dataset.ding),'instruction')
  assert.deepEqual(await calls('omniOpen'),[])
  if(mode==='stale-file'){
    await waitCall('omniAttachments')
    await q('instruction').fill('只修改第一版')
    await row(2,'choose').click()
    await waitCall('omniAttachments',2)
    assert.equal(await row(2,'instruction').inputValue(),'')
    await q('instruction').fill('只修改第二版')
    await p.evaluate(()=>window.held.first())
    await frame()
    assert.equal(await row(2,'instruction').inputValue(),'只修改第二版')
    assert.deepEqual(await calls('omniOpen'),[])
    await q('filename').nth(2).click()
    await waitCall('omniOpen')
    const openings=await calls('omniOpen')
    assert.equal(openings.length,1)
    assert.equal(openings[0].notificationId,'target-2')
    assert.equal(openings[0].formVersion,'ding:target-2')
    await shot('same-name-late-response')
    return
  }
  if(mode==='no-permission'){
    await q('retry', '[data-for="source"]').first().waitFor()
    await q('instruction').fill(instruction)
    await shot('blocked')
    assert(await q('edit').isDisabled())
    await q('retry', '[data-for="source"]').first().click()
    await q('edit',':enabled').waitFor()
    assert.equal(await q('instruction').inputValue(),instruction)
  }
  assert.deepEqual(await calls('omniOpen'),[])
  assert.equal(await q('query').inputValue(),query)
  assert.equal(await q('result').count(),multi?3:1)
  if(mode!=='no-permission')assert(await q('edit').isDisabled())
  if(mode==='slow-open'){
    await row(0,'filename').click()
    await waitCall('omniOpen')
    await q('instruction').fill(instruction)
    await q('edit',':enabled').waitFor()
    await p.evaluate(()=>window.held.open())
  }
  if(mode==='open-error'||mode==='other-open-error'){
    const i=mode==='open-error'?0:1
    await q('instruction').fill(instruction)
    await row(i,'open').click()
    await row(i,'open-error').waitFor()
    assert.match(await row(i,'open-error').innerText(),/默认打开程序|打开失败|无法打开/)
    assert.equal(await row(0,'instruction').inputValue(),instruction)
    assert(await q('edit').isEnabled())
    await shot('blocked')
    await row(i,'open').click()
    await waitCall('omniOpen',2)
    await row(i,'open-error').waitFor({state:'detached'})
  }
  if(mode==='readonly'){
    await p.getByText(/权限/).first().waitFor()
    await shot('blocked')
    assert(await q('edit').isDisabled())
    assert.deepEqual(await calls('omniEdit'),[])
    return
  }
  if(mode==='multiple'){
    await q('instruction').fill(instruction)
    await q('filename').nth(1).click()
    await waitCall('omniOpen')
    assert.equal((await calls('omniOpen'))[0].notificationId,'target-1')
    assert.equal((await calls('omniOpen'))[0].kind,'ppt')
    assert.equal(await row(0,'instruction').inputValue(),instruction)
    await q('filename').first().click()
    await waitCall('omniOpen',2)
    assert.equal(await q('instruction').inputValue(),instruction)
  }
  if(mode==='same-name'){
    await q('instruction').fill(instruction)
    await row(2,'choose').click()
    assert.equal(await row(2,'instruction').inputValue(),'')
    await q('instruction').fill('另一版要求')
    await row(2,'choose').click()
    assert.equal(await q('instruction').count(),0)
    await row(2,'choose').click()
    assert.equal(await row(2,'instruction').inputValue(),'另一版要求')
    await row(0,'choose').click()
    assert.equal(await row(0,'instruction').inputValue(),instruction)
    assert.deepEqual(await calls('omniOpen'),[])
    await shot('drafts')
  }
  if(mode==='evidence-held') await waitCall('omniEvidence')
  if(mode.endsWith('document-only')){
    assert.deepEqual(await calls('omniEvidence'),[])
    assert.equal(await q('sources').count(),0)
    assert.equal(await q('sender').count(),0)
  }
  if(mode==='history'){
    assert.equal(await q('read-history').isVisible(),false)
    await q('sources').click()
    assert.equal((await calls('omniEvidence'))[0].readHistory,false)
    await q('read-history').click()
    await waitCall('omniEvidence',2)
    assert.equal((await calls('omniEvidence'))[1].readHistory,true)
    await q('toggle').first().click()
    await shot('excluded')
    await q('sources').click()
  }
  if(c.width===1280){
    assert(await q('reason').isVisible())
    await shot('disabled')
    assert.equal(await q('evidence').first().isVisible(),false)
  }
  await q('instruction').fill(instruction)
  if(mode==='versions'){
    await q('form').waitFor()
    assert(await q('edit').isDisabled())
    await q('form').selectOption('a')
    await q('edit',':enabled').waitFor()
    assert.equal(await q('instruction').inputValue(),instruction)
    await q('form').selectOption('b')
    await waitCall('omniAttachments',3)
    assert.equal(await q('instruction').inputValue(),'')
    await q('instruction').fill('同一时间分享的第二个版本')
    await q('form').selectOption('a')
    assert.equal(await q('instruction').inputValue(),instruction)
    assert.deepEqual(await calls('omniOpen'),[])
    const versions=await calls('omniAttachments')
    assert.deepEqual(versions.slice(1).map(v=>[v.discoveryId,v.formKey]),[['group','a'],['group','b']])
    await shot('version-restored')
  }
  if(mode==='reopen'){
    await q('open').first().click()
    await waitCall('omniOpen')
    await q('filename').first().click()
    await waitCall('omniOpen',2)
    assert.equal(await q('instruction').inputValue(),instruction)
  }
  if(mode==='sheet-ambiguity'){
    await q('edit',':enabled').waitFor()
    assert.equal(await q('sheet').isVisible(),false)
    await q('edit').click()
    await q('sheet').waitFor()
    assert.equal(await q('open-copy').count(),0)
    assert(await q('edit').isDisabled())
    await shot('ambiguous-sheet')
    await q('sheet').selectOption('跟踪')
  }
  if(mode==='manual-sheet'){
    await q('pick-tab').click()
    await q('online-tab').selectOption('1')
    await waitCall('omniOnline',2)
  }
  if(['ambiguous','partial-directory'].includes(mode)){
    await q('edit',':enabled').waitFor()
    assert.equal(await q('online-tab').isVisible(),false)
    await q('edit').click()
    await q('online-tab').waitFor()
    assert.deepEqual(await calls('omniConfirm'),[])
    assert.equal(await q('confirm').count(),0)
    assert(await q('edit').isDisabled())
    await shot('ambiguous')
    await q('online-tab').selectOption(mode==='partial-directory'?'0':'1')
  }
  await q('edit',':enabled').waitFor()
  if(!en)assert.equal((await q('edit').innerText()).trim(),online?'查看修改':'修改并另存')
  await visible('edit')
  if(mode==='single-tab'||mode==='named-tab')assert.equal(await q('online-tab').isVisible(),false)
  await shot('ready')
  await q('edit').click()
  await waitCall('omniEdit',['ambiguous','sheet-ambiguity','partial-directory'].includes(mode)?2:1)
  if(mode==='evidence-held')await p.evaluate(()=>window.held.evidence())
  if(mode==='save-error'){
    await p.getByText(/保存|磁盘/).first().waitFor()
    assert.equal(await q('instruction').inputValue(),instruction)
    await shot('blocked')
    await q('edit').click()
  }
  const edit=(await calls('omniEdit')).at(-1)
  assert.equal(edit.kind,kind)
  assert.equal(edit.instruction,instruction)
  assert.equal(edit.notificationId,'target-0')
  if(mode==='versions')assert.equal(edit.formVersion,'ding:a')
  if(mode==='history')assert.deepEqual(edit.keys,['update'])
  if(mode==='evidence-held')assert.deepEqual(edit.keys,[])
  if(['ambiguous','manual-sheet'].includes(mode))assert.equal(edit.tab,1)
  if(mode==='partial-directory')assert.equal(edit.tab,0)
  if(mode==='sheet-ambiguity')assert.equal(edit.sheet,'跟踪')
  if(mode==='named-tab')assert.equal(edit.tab,undefined)
  await q('change').first().waitFor()
  assert.equal(await q('query').inputValue(),query)
  assert.equal(await q('result').count(),multi?3:1)
  assert.equal(await q('unresolved').isVisible(),mode!=='evidence-held'&&(!returning||mode==='send-unresolved'))
  assert.equal(await q('change').count(),mode==='evidence-held'?1:mode==='long'?10:2)
  assert.deepEqual(await calls('omniConfirm'),[])
  assert.deepEqual(await calls('omniReturnPreview'),[])
  assert.deepEqual(await calls('omniReturnConfirm'),[])
  if(online)assert.equal(await q('return-preview').count(),0)
  await shot('review')
  if(mode==='keep-review'||mode==='keep-copy'){
    const button=online?'confirm':'open-copy'
    await row(1,'open').click()
    await waitCall('omniOpen')
    assert.equal((await calls('omniOpen'))[0].notificationId,'target-1')
    assert.equal(await row(0,'instruction').inputValue(),instruction)
    assert(await row(0,button).isVisible())
    await row(1,'choose').click()
    assert.equal(await row(1,'instruction').inputValue(),'')
    assert.equal(await q(button).count(),0)
    await row(0,'choose').click()
    await row(0,button).waitFor()
    assert.equal(await row(0,'instruction').inputValue(),instruction)
    assert.equal((await calls('omniEdit')).length,1)
    assert.equal((await calls('omniOpen')).length,1)
    assert.deepEqual(await calls('omniConfirm'),[])
    await shot('restored-result')
  }
  if(!online){
    assert.equal(await q('confirm').count(),0)
    if(returning){
      if(mode==='send-latest'){
        await q('continue').click()
        assert.equal(await q('return-preview').count(),0)
        await q('instruction').fill('把“联调完成”替换为“已联调”')
        await q('edit').click()
        await waitCall('omniEdit',2)
        assert.equal((await calls('omniEdit'))[1].copyToken,'private-copy-1')
        await q('review').waitFor()
      }
      return checkDelivery()
    }
    if(kind==='excel'){
      await q('compare').click()
      await p.getByText('本人已提交的进展',{exact:true}).first().waitFor()
      await shot('comparison')
    }
    const n=(await calls('omniOpen')).length
    await q('open-copy').first().click()
    await waitCall('omniOpen',n+1)
    assert.equal((await calls('omniOpen')).at(-1).copyToken,['save-error','sheet-ambiguity'].includes(mode)?'private-copy-2':'private-copy-1')
    if(mode==='continue'){
      await q('continue').click()
      await q('instruction').fill('把“联调完成”替换为“已联调”')
      await q('edit').click()
      await waitCall('omniEdit',2)
      assert.equal((await calls('omniEdit'))[1].copyToken,'private-copy-1')
      await q('open-copy').click()
      await waitCall('omniOpen',n+2)
      assert.equal((await calls('omniOpen')).at(-1).copyToken,'private-copy-2')
      await q('continue').click()
      await q('use-original').click()
      assert.equal(await q('open-copy').count(),0)
      await shot('restored')
    }
    return
  }
  assert.equal(await q('change','[data-status=pending]').count(),mode==='long'?10:2)
  assert.equal((await q('confirm').innerText()).trim(),'确认写入')
  if(['named-tab','ambiguous'].includes(mode))assert.match(await q('review').innerText(),/联调明细/)
  await visible('confirm')
  if(mode==='revised'){
    await q('instruction').fill(instruction.replace('等待验收','即将验收'))
    assert.equal(await q('confirm').count(),0)
    assert.deepEqual(await calls('omniConfirm'),[])
    await q('edit').click()
    await waitCall('omniEdit',2)
    await q('confirm').waitFor()
    assert.match(await q('review').innerText(),/即将验收/)
    assert.doesNotMatch(await q('review').innerText(),/等待验收/)
  }
  if(mode==='requery'||mode.startsWith('draft-')){
    await q('query').fill('另一个项目')
    await q('search').click()
    await waitCall('omniSearch',2)
    await q('filename').first().waitFor()
    assert.equal(await q('confirm').count(),0)
    assert.deepEqual(await calls('omniConfirm'),[])
    await row(0,'choose').click()
    assert.deepEqual(await calls('omniOpen'),[])
    assert.equal(await q('instruction').inputValue(),mode==='draft-new-version'?'':instruction)
    assert.equal(await q('confirm').count(),0)
    return
  }
  if(mode==='cancel'){
    await q('return').first().click()
    assert.equal(await q('confirm').count(),0)
    assert.equal(await q('instruction').inputValue(),instruction)
    assert.deepEqual(await calls('omniConfirm'),[])
    return
  }
  if(mode==='double'){
    await q('confirm').evaluate(el=>{el.click();el.click()})
    await waitCall('omniConfirm')
    await p.evaluate(()=>window.held.write())
  }else await q('confirm').click()
  await q('change','[data-status=pending]').first().waitFor({state:'detached'})
  assert.deepEqual(await calls('omniConfirm'),[{token:['ambiguous','revised','partial-directory'].includes(mode)?'private-confirm-2':'private-confirm-1'}])
  assert.equal(await q('confirm').count(),0)
  const expected=mode==='long'?{done:10}:mode==='unknown'?{unknown:2}:mode==='stale'?{failed:2}:['conflict','send-conflict'].includes(mode)?{conflict:1,done:1}:{done:2}
  for(const [status,n] of Object.entries(expected))assert.equal(await q('change','[data-status='+status+']').count(),n)
  await shot('final')
  if(returning)await checkDelivery()

  async function checkDelivery(){
    const preview=q('return-preview'),dialog=q('return-dialog'),confirm=q('return-confirm')
    const assertNotSent=async()=>{
      assert.deepEqual(await calls('omniReturnConfirm'),[])
      assert.deepEqual(await calls('omniReturnStatus'),[])
    }
    const receipt='11111111-2222-4333-8444-55555555555'+(mode==='send-latest'?2:1)
    await assertNotSent()
    assert.deepEqual(await calls('omniReturnPreview'),[])
    if(['send-no-source','send-unresolved','send-conflict','send-document-only'].includes(mode)){
      assert.equal(await preview.count(),0)
      assert.equal(await confirm.count(),0)
      return
    }
    assert.equal((await preview.innerText()).trim(),online?'通知原会话':'发回钉钉')
    await preview.click()
    await waitCall('omniReturnPreview')
    assert.deepEqual(await calls('omniReturnPreview'),[{receipt}])
    await assertNotSent()
    if(['send-blocked','send-stale','send-source-empty','send-ambiguous','send-expired','send-wrong-link'].includes(mode)){
      await q('return-result','[data-status=blocked]').waitFor()
      assert.equal(await dialog.count(),0)
      assert.equal(await confirm.count(),0)
      assert.match(await q('return-result').innerText(),/核实|核对|切换/)
      await shot('send-blocked')
      return
    }
    await dialog.waitFor()
    if(mode==='send-preview-cancel'){
      assert.equal(await confirm.count(),0)
      await q('return-cancel').click()
      await p.evaluate(()=>window.held.preview())
      await frame()
      assert.equal(await dialog.count(),0)
      assert.equal(await confirm.count(),0)
      await assertNotSent()
      await shot('cancelled-before-review')
      return
    }
    await confirm.waitFor()
    assert.equal((await confirm.innerText()).trim(),online?'确认通知':'确认发送')
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.ding),'return-cancel')
    assert.match(await dialog.innerText(),/赵林 · 试点组织/)
    if(online){
      assert.match(await dialog.innerText(),/https:\/\/alidocs\.dingtalk\.com\/i\/nodes\/MockTest123456/)
      assert.match(await dialog.innerText(),/不改变访问权限/)
    }else{
      assert.match(await dialog.innerText(),mode==='send-latest'?/修改副本_2_/ : /修改副本_/)
      assert.match(await dialog.innerText(),/\.docx|\.xlsx|\.pptx/)
    }
    if(mode==='send-multiple'){
      assert.equal(await q('return-source').count(),2)
      assert.equal(await q('return-source',':checked').count(),0)
      assert(await confirm.isDisabled())
      await shot('choose-source')
      await q('return-source').nth(1).check()
      assert.equal(await q('return-source',':checked').count(),1)
      assert.match(await dialog.innerText(),/群聊 · 产品评审小组/)
      assert.match(await dialog.innerText(),/顾文 · 2026-10-17 11:13/)
    }else{
      assert.match(await dialog.innerText(),mode==='send-private'?/单聊 · 林明/:/群聊 · 试点联调小组/)
      assert.match(await dialog.innerText(),/林明 · 2026-10-16 13:40/)
    }
    assert(await confirm.isEnabled())
    await visible('return-confirm')
    await shot('confirm-delivery')
    await confirm.press('Enter')
    await frame()
    await assertNotSent()
    if(mode==='send-cancel'){
      await confirm.evaluate(el=>el.click())
      await frame()
      await assertNotSent()
      await q('return-cancel').click()
      await dialog.waitFor({state:'detached'})
      assert(await q('open-copy').isVisible())
      await preview.click()
      await waitCall('omniReturnPreview',2)
      await dialog.waitFor()
      await p.keyboard.press('Escape')
      await dialog.waitFor({state:'detached'})
      await assertNotSent()
      await shot('cancelled')
      return
    }
    if(mode==='send-double'){
      await confirm.dblclick()
      await waitCall('omniReturnConfirm')
      assert(await confirm.isDisabled())
      assert(await q('return-cancel').isDisabled())
      await p.evaluate(()=>window.held.send())
    }else await confirm.click()
    await waitCall('omniReturnConfirm')
    await dialog.waitFor({state:'detached'})
    const sourceId='aaaa1111-2222-4333-b444-55555555555'+(mode==='send-multiple'?2:mode==='send-private'?3:1)
    const expected=[{token:'cccc1111-2222-4333-b444-555555555551',sourceId,confirmed:true}]
    const reopenResult=async status=>{
      await row(0,'choose').click()
      assert.equal(await q('review').count(),0)
      await row(0,'choose').click()
      await q('return-result','[data-status='+status+']').waitFor()
      assert.equal(await preview.count(),0)
      assert.equal(await confirm.count(),0)
      assert.deepEqual(await calls('omniReturnConfirm'),expected)
    }
    assert.deepEqual(await calls('omniReturnConfirm'),expected)
    assert.deepEqual(await calls('omniReturnStatus'),[])
    assert.equal(await preview.count(),0)
    assert.equal(await confirm.count(),0)
    if(mode==='send-unknown'||mode==='send-lost'){
      const status=q('return-status')
      await status.waitFor()
      assert.match(await q('return-result').innerText(),/结果不明|回执不明/)
      await reopenResult('unknown')
      await shot('unknown')
      await status.click()
      await q('return-result','[data-status=checking]').waitFor()
      await reopenResult('checking')
      assert.equal(await preview.count(),0)
      assert.equal(await confirm.count(),0)
      await status.click()
      await waitCall('omniReturnStatus',2)
      assert.deepEqual(await calls('omniReturnStatus'),[{receipt},{receipt}])
    }
    await q('return-result','[data-status='+(mode==='send-failed'?'failed':'sent')+']').waitFor()
    if(mode==='send-failed'||mode==='send-group')await reopenResult(mode==='send-failed'?'failed':'sent')
    assert.equal(await preview.count(),0)
    assert.equal(await q('return-status').count(),0)
    assert.deepEqual(await calls('omniReturnConfirm'),expected)
    assert.deepEqual(await calls('omniReturnPreview'),[{receipt}])
    if(online)assert.equal((await calls('omniConfirm')).length,1)
    await shot('delivery-result')
  }
}
