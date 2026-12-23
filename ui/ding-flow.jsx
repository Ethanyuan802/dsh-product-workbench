import * as React from 'react'
import { DingTask } from './ding-task.jsx'

const empty={query:'',days:180,hideRecent:false}
const filesOff={form:'',formVersion:'',fileName:'',sourceError:'',sheets:[],sheet:'',topics:[],copy:null,openStatus:'',openError:'',
  forms:[],formKey:'',variantsRoot:'',online:null,tab:undefined,askTab:false,tabProblem:'',result:null,submitted:null,materialError:'',evidence:null}
const localKinds=['word','ppt','excel']
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const scope=v=>({notificationId:v.task?.id||'',asOf:v.asOf||''})
const active=v=>(v.evidence?.items||[]).filter(i=>!i.excluded&&!v.excluded.includes(i.key))
const verify=v=>({...scope(v),evidenceId:v.evidence?.evidenceId,keys:active(v).map(i=>i.key)})
const original=v=>({...scope(v),kind:v.kind,...(v.form?{form:v.form,formVersion:v.formVersion}:{})})
const sheetParams=v=>({...original(v),sheet:v.sheet||'',instruction:v.instruction})
const fileKey=v=>JSON.stringify([v.task?.id,v.kind])
const targetKey=v=>JSON.stringify([fileKey(v),v.asOf,v.formKey||''])
const draftKey=v=>JSON.stringify([v.task?.draftKey||v.task?.id,v.kind])
const freshEditor={...filesOff,task:null,kind:'',error:'',instruction:'',asOf:'',extraText:'',excluded:[],
  autoTab:undefined,readHistory:false,evidenceTopics:'',confirming:false,comparing:false}
const openingOff={openingId:'',openedId:'',openingError:''}
function remember(cache,key,value){
  cache.delete(key)
  if(cache.size>=32)cache.delete(cache.keys().next().value)
  cache.set(key,value)
}
const keyOf=topics=>(topics||[]).join('\n')
const present=s=>!!s?.trim()
// A newly loaded panel can still be talking to a pre-file-search host.
// Reject the whole page before displaying any titles, messages or open actions.
const textField=value=>typeof value==='string'&&!!value.trim()
function fileSearchPage(page){
  if(!Array.isArray(page?.hints)||!page.hints.every(h=>typeof h==='string')||
    !Array.isArray(page.items)||typeof page.partial!=='boolean'||!textField(page.term))return false
  const ids=new Set()
  const extensions={word:/\.docx$/iu,ppt:/\.pptx$/iu,excel:/\.xlsx$/iu}
  return page.items.every(item=>{
    if(!textField(item?.id)||ids.has(item.id)||!textField(item.title)||item.title!==item.taskTitle||
      typeof item.sender!=='string'||!textField(item.source)||!textField(item.time)||
      !Array.isArray(item.kinds)||item.kinds.length!==1||item.kinds[0]!==item.kind||
      !Array.isArray(item.attachmentNames)||!Array.isArray(item.events))return false
    ids.add(item.id)
    if(item.kind==='online')return item.hasOnlineUrl===true&&['ding','tencent'].includes(item.onlineProvider)&&!item.attachmentNames.length
    return localKinds.includes(item.kind)&&!item.hasOnlineUrl&&item.attachmentNames.length===1&&
      textField(item.attachmentNames[0])&&extensions[item.kind].test(item.attachmentNames[0])
  })
}
const issueFor={
  'ding-host-mismatch':['工作台未收到新版文件搜索结果。请先保存工作，完全退出 DeepSeek Harness 后重新打开，再查找。仅刷新页面无法更新后台。',
    'The file search service is out of sync. Save your work, fully quit DeepSeek Harness, reopen it and search again. Refreshing this page alone will not update the service.'],
  'ding-query':['请输入文件名、项目、发送人或通知关键词。','Enter a file name, project, sender or notice keyword.'],
  'ding-auth':['请先登录钉钉并授权工作台读取。然后重新查找。','Sign in to DingTalk and grant access, then search again.'],
  'ding-unavailable':['未连接钉钉，请检查 DWS 是否已安装并登录，再重新查找。','DingTalk unavailable. Check DWS installation and sign-in.'],
  'ding-timeout':['钉钉查询超时，请缩短查询时间或重试。','DingTalk timed out. Shorten the period or retry.'],
  'ding-local':['无法读取项目文件，请检查文件是否存在或已被修改。','Check whether the project file exists or has changed.'],
  'ding-attachment':['附件未能读取，请核对钉钉文件权限、有效期，或选择其他版本。','Check access and expiry or select another version.'],
  'ding-notice':['通知已失效，请重新查找任务。','This notice is no longer available. Search again.'],
  'ding-response':['钉钉返回内容不完整，请重新查找。','DingTalk returned an incomplete response. Search again.'],
  READ_ONLY:['当前会话只读，请切换到可写模式。','This session is read-only. Switch to write mode.'],
  OPEN_FAILED:['无法打开文件，请检查访问权限和默认打开程序。','Check access and the default application.'],
  STALE_CHANGE:['文件或修改记录已过期，请重新选择原件。','The file or edit has expired. Select the original again.'],
  SAVE_FAILED:['未能保存新副本，请检查项目写入权限和磁盘空间。','Could not save a new copy. Check project access and available space.'],
  MODEL_LIMIT:['模型输出达到长度上限，请缩小修改范围。','The model hit its output limit. Request fewer edits.'],
  TABLE_RESULT:['模型返回了范围外、重复或无效的单元格。未采用本次结果，可缩小范围重试。','The response included invalid or out-of-range cells. No suggestions applied. Try a smaller range.'],
  FLASH_REQUIRED:['请在 Harness 中选择已配置的 DeepSeek Flash，或写明要替换的原文和新内容。','Select your configured DeepSeek Flash model in Harness and retry.']
}

// The task is the unit of navigation. State is held only for this mounted project.
// Never pass a raw chat, a DWS identifier or a workbook path to a model session.
export function DingFlow({english,call,onHome,message,initial}) {
  const t=(zh,en)=>english?en:zh
  const [view,render]=React.useState(()=>({...empty,...freshEditor,...openingOff,recent:!initial?.task&&!initial?.searched,...initial}))
  const state=React.useRef(view)
  const requests=React.useRef(new Map())
  const savedTargets=React.useRef(new Map())
  const lastTargets=React.useRef(new Map())
  const instructions=React.useRef(new Map())
  const recentPage=React.useRef()
  const current=()=>state.current
  const commit=patch=>{
    const jobs=requests.current
    const busy=jobs.has('draft')?'draft':jobs.has('search')?'search':jobs.has('open')?'open':jobs.has('source')?'load':''
    state.current={...current(),...patch,busy,loadingRecent:jobs.has('recent'),loadingSource:jobs.has('source'),loadingEvidence:jobs.has('evidence')}
    render(state.current)
  }
  function cancel(...names) {
    const jobs=requests.current
    for(const k of names.length?names:[...jobs.keys()]){ jobs.get(k)?.abort();jobs.delete(k) }
  }
  React.useEffect(()=>{
    if(current().recent)recent()
    return ()=>cancel()
  },[])
  const explain=(e,fallback)=>issueFor[e.message]?.[english?1:0]||message?.(e,fallback)||t('操作未完成，请重试。','Please retry.')
  const perform=async(key,work,catchError)=>{
    cancel(key)
    const ctl=new AbortController()
    requests.current.set(key,ctl)
    commit({})
    try{await work(ctl.signal)}
    catch(e){if(!ctl.signal.aborted)catchError(e)}
    finally{
      if(requests.current.get(key)===ctl){requests.current.delete(key);commit({})}
    }
  }
  async function load(action,input,signal) {
    for(let i=0;;i++){
      signal.throwIfAborted()
      try{
        const data=await call('omni'+action,input,signal)
        signal.throwIfAborted()
        return data
      }catch(e){
        if(e.message!=='BUSY'||i===4||!['Search','Online','Evidence','Forms','Attachments','Table','Open'].includes(action))throw e
        await delay([400,800,1600,2400][i])
      }
    }
  }
  function evidence(readHistory=false) {
    const v=current()
    if(!v.task?.id||v.task.documentOnly||v.busy==='draft'||v.result)return
    commit({materialError:'',evidence:null,readHistory,evidenceTopics:keyOf(v.topics)})
    void perform('evidence',async signal=>{
      const data=await load('Evidence',{...scope(v),topics:v.topics||[],readHistory},signal)
      commit({evidence:data,evidenceTopics:keyOf(v.topics)})
    },e=>commit({materialError:explain(e,'DISCOVERY')}))
  }

  // Only the selected attachment is resolved. Read-only context must never lock the edit button.
  function metadata(wait=false){
    const v=current()
    if(v.kind!=='excel'||!v.form||v.copy||v.result||v.busy==='draft')return
    void perform('metadata',async signal=>{
      if(wait){await delay(450);signal.throwIfAborted()}
      const {sheets,topics=[]}=await load('Table',sheetParams(v),signal)
      commit({sheets:sheets||[],topics})
      if(!current().readHistory&&keyOf(topics)!==current().evidenceTopics)evidence()
    },()=>{})
  }
  // External viewing has its own request and row status. It never selects a task,
  // reads its evidence or updates the active editor, including on a late failure.
  const openFailure=e=>issueFor[e.message]||['DISCOVERY','WORKSPACE_CHANGED','ACCESS_DENIED','BUSY'].includes(e.message)?
    explain(e,'INVALID_FILE'):t('未能打开文件，请检查访问权限和默认打开程序后重试。','Check access and the default app, then try again.')
  async function resolveFile(v,signal){
    const choice=v.formKey?{formKey:v.formKey,discoveryId:v.variantsRoot}:{}
    return load(v.kind==='excel'?'Forms':'Attachments',{...scope(v),kind:v.kind,...choice},signal)
  }
  function viewOriginal(task){
    const v=current()
    if(!task?.id||v.openingId===task.id||v.busy==='draft')return
    const active=v.task?.id===task.id
    const target=active&&v.kind!=='online'?v:{task,kind:task.kind}
    commit({...openingOff,openingId:task.id})
    return perform('view',async signal=>{
      const params=original(target)
      if(target.kind!=='online'&&!params.form){
        const {template,reason,forms}=await resolveFile(target,signal)
        if(!template?.path||!template.version){
          const warning=forms?.length?t('请点“编辑”选择具体版本，再打开原件。','Select the version under Edit before opening.'):
            reason||t('无法读取原件，请核对权限或有效期后重试。','Check access and expiry before trying again.')
          commit({openedId:task.id,openingId:'',openingError:warning})
          return
        }
        params.form=template.path
        params.formVersion=template.version
      }
      signal.throwIfAborted()
      const result=await load('Open',params,signal)
      if(!result?.opened)throw new Error('OPEN_FAILED')
      commit({openedId:task.id,openingId:'',openingError:''})
    },e=>commit({openedId:task.id,openingId:'',openingError:openFailure(e)}))
  }
  function openCopy(){
    const v=current()
    if(v.busy||!v.copy?.token)return
    commit({openStatus:'',openError:''})
    return perform('open',async signal=>{
      const result=await load('Open',{...original(v),copyToken:v.copy.token},signal)
      if(!result?.opened)throw new Error('OPEN_FAILED')
      commit({openStatus:t('已请求系统打开副本','Sent the copy to the default app')})
    },e=>commit({openError:openFailure(e)}))
  }
  function lookup(){
    const v=current()
    if(!v.task?.id||v.kind==='online'&&(v.asOf||!v.task.hasOnlineUrl)||v.task.onlineProvider==='tencent')return
    void perform('source',async signal=>{
      commit({sourceError:''})
      if(v.kind==='online'){
        const online=await load('Online',{...scope(v),tab:v.tab,instruction:v.instruction},signal)
        commit({online,autoTab:online.tab})
        return
      }
      if(!localKinds.includes(v.kind))return
      const list=await resolveFile(v,signal)
      const f=list.template
      const forms=v.formKey?v.forms:list.forms||[]
      commit({forms,variantsRoot:v.formKey?v.variantsRoot:list.discoveryId,
        ...(f?{form:f.path,formVersion:f.version,fileName:f.name,formKey:v.formKey||(forms.length===1?forms[0].key:'')}:
          {sourceError:list.reason||''})})
      if(f)metadata()
    },e=>commit({sourceError:explain(e,'DISCOVERY')}))
  }
  // Keep snapshots per returned resource, cutoff and attachment choice. Across
  // fresh searches only text may follow an opaque, backend-verified file key.
  function stash(){
    const v=current()
    if(!v.task)return
    const snapshot=Object.fromEntries(Object.keys(freshEditor).map(key=>[key,v[key]]))
    const key=targetKey(v)
    remember(savedTargets.current,key,{...snapshot,openError:'',openStatus:''})
    remember(lastTargets.current,fileKey(v),key)
    if(!v.asOf&&v.forms.length<=1)remember(instructions.current,draftKey(v),v.instruction)
  }
  function reload(change,restore=false){
    const prior=current()
    stash()
    cancel('source','metadata','evidence')
    const next={...freshEditor,task:prior.task,kind:prior.kind,instruction:prior.instruction,...change}
    const key=restore?lastTargets.current.get(fileKey(next)):targetKey(next)
    const saved=savedTargets.current.get(key)
    commit(saved?{...saved,task:next.task}:next)
    const v=current()
    if(!v.task||v.result||v.asOf&&v.task.time&&v.asOf<v.task.time)return
    if(!v.form&&!v.online)lookup()
    else if(v.kind==='excel'&&!v.sheets.length)metadata()
    if(!v.evidence)evidence()
  }
  function choose(task){
    const v=current()
    if(!task.id||![...localKinds,'online'].includes(task.kind)||task.onlineProvider==='tencent'||
      ['draft','search','open'].includes(v.busy))return
    // A partial recent-page retry must not replace a newly selected editor.
    cancel('recent')
    if(v.task?.id===task.id){
      stash()
      cancel('source','metadata','evidence')
      commit(freshEditor)
      return
    }
    const instruction=instructions.current.get(draftKey({task,kind:task.kind}))||''
    reload({task,kind:task.kind,instruction},true)
  }
  function selectVersion(formKey){
    const v=current()
    if(!formKey||v.busy||formKey===v.formKey)return
    reload({asOf:v.asOf,formKey,forms:v.forms,variantsRoot:v.variantsRoot,instruction:v.formKey?'':v.instruction})
  }
  function recent(){
    if(!current().recent||current().task||requests.current.has('recent'))return
    commit({recentError:''})
    void perform('recent',async signal=>{
      const page=await load('Recent',{},signal)
      if(page?.recent!==true||!fileSearchPage(page)||page.items.some(item=>!['shared','visited'].includes(item.activity)||
        !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/u.test(item.time)))
        throw new Error('ding-host-mismatch')
      const tasks=[...page.items].sort((a,b)=>b.time.localeCompare(a.time))
      recentPage.current={tasks,hints:page.hints,partial:page.partial,period:7}
      commit(recentPage.current)
    },e=>commit({recentError:issueFor[e.message]?explain(e,'DISCOVERY'):
      t('近期文件加载失败，请检查网络和钉钉登录状态，或直接查找。','Recent files could not load. Check your connection and sign-in, or search directly.')}))
  }
  function clear(){
    const v=current()
    if(['draft','open'].includes(v.busy))return
    if(v.recent){commit({query:''});return}
    stash()
    cancel()
    commit({...freshEditor,...openingOff,query:'',searched:'',tasks:[],hints:[],partial:false,recent:true,
      recentError:'',...recentPage.current})
    if(!recentPage.current)recent()
  }
  function search(){
    const {query,days,busy}=current()
    if(!present(query)||['draft','search','open'].includes(busy))return
    stash()
    cancel()
    commit({...freshEditor,...openingOff,tasks:undefined,hints:[],partial:false,searched:'',recent:false})
    void perform('search',async signal=>{
      const page=await load('Search',{query,days},signal)
      if(page?.recent||!fileSearchPage(page))throw new Error('ding-host-mismatch')
      const {items,partial,hints}=page
      // Never restore a confirmation or a stale file handle into a new search.
      for(const item of items)lastTargets.current.delete(fileKey({task:item,kind:item.kind}))
      commit({tasks:items,partial,hints,searched:query,period:days})
    },e=>commit({error:e instanceof SyntaxError?issueFor['ding-host-mismatch'][english?1:0]:
      issueFor[e.message]?explain(e,'DISCOVERY'):
      ['BUSY','ACCESS_DENIED','NO_SESSION','WORKSPACE_CHANGED','TIMEOUT'].includes(e.message)?explain(e,'NO_SESSION'):
      t('钉钉搜索未完成，请检查网络和钉钉登录状态后重新查找。','Check your connection and DingTalk sign-in, then search again.')}))
  }
  function change(patch){
    if(current().busy==='draft')return
    if('query' in patch&&!patch.query)return clear()
    if('query' in patch||'days' in patch){
      if(current().busy==='search')cancel('search')
      commit({...patch,...(!current().task?{error:''}:{})})
      return
    }
    if('hideRecent' in patch){commit(patch);return}
    if('instruction' in patch){
      // A new instruction invalidates a pending confirmation before it can be used.
      commit({error:'',result:null,submitted:null,autoTab:undefined,tabProblem:'',...patch})
      metadata(true)
    }else commit({error:'',...patch})
  }
  const v=view
  const online=v.kind==='online'
  const canOpen=online?!!(v.task?.id&&v.task.hasOnlineUrl&&!v.asOf):!!(v.form&&v.formVersion)
  // Incomplete directories can expose just one visible sheet; it is not safe to assume it is the only one.
  const canClarify=online&&(v.online?.tabs?.length&&v.online.tab==null||/业务编号/u.test(v.online?.reason||''))
  const sourceBlocker=v.asOf&&v.task?.time&&v.asOf<v.task.time?t('截止时间早于本次通知，请在任务依据中重新选择。','Choose a cutoff after the request.'):
    v.sourceError||(online?
      v.asOf?t('请在任务依据中切到“查最新”，再修改在线文档。','Switch to Latest to access the online document.'):
      !canOpen?t('缺少可核实的原件链接，请重新查找。','No verified document link. Search again.'):
      !canClarify&&!v.online?.available?v.online?.reason||t('暂时无法修改，请打开原件核实权限后重试。','Check edit access in the original and retry.'):''
      :canOpen?'':v.forms?.length?t('请核对并选择原件。','Select the original.'):t('未能读取原件，请重试或选择其他版本。','Retry or select another version.'))
  const editBlocker=sourceBlocker||v.tabProblem||(!present(v.instruction)?t('请写明修改位置和内容。','Describe where and what to change.'):'')
  const enriched={...v,editBlocker,canOpen}
  function edit(){
    if(current().busy||current().result||editBlocker)return
    cancel('metadata','evidence')
    commit({error:'',openStatus:'',submitted:null,tabProblem:'',materialError:v.loadingEvidence?
      t('本次未使用仍在查找的材料，可重新查找。','Pending sources were not used. Refresh to look again.'):v.materialError})
    void perform('draft',async signal=>{
      const result=await load('Edit',{...sheetParams(v),...verify(v),extraText:v.extraText,english,
        ...(v.tab!=null?{tab:v.tab}:{}),...(v.copy?{copyToken:v.copy.token}:{})},signal)
      if(!Array.isArray(result?.changes))throw new Error('MODEL')
      const tabs=online?result.tabs:result.sheets
      const chosen=online?result.tab:result.sheet
      if(!result.changes.length&&!result.token&&!result.copyToken&&tabs?.length&&(chosen==null||chosen==='')){
        commit({askTab:true,tabProblem:result.unresolved?.join(' ')||t('请选择要修改的页签。','Choose a tab.'),
          ...(online?{online:{...v.online,tabs}}:{sheets:tabs})})
        return
      }
      const copy=!online&&result.copyToken?{token:result.copyToken,name:result.name}:v.copy
      commit({result,copy,...(online&&result.tabs?{online:{...v.online,tabs:result.tabs},autoTab:result.tab}:{})})
    },e=>commit({error:e.message==='RESULT'&&v.kind!=='excel'?t('没有定位到修改位置，请补充章节、页码或字段名。','Name the section, slide or field to update.'):explain(e,'MODEL')}))
  }
  function confirm(){
    const {result}=current()
    if(current().busy||!online||!result?.token||!result.changes.some(c=>c.status==='pending'))return
    // Consume the authorization before the request. Neither BUSY nor a lost reply permits replay.
    const {token,receipt,...pending}=result
    commit({result:pending,confirming:true,error:'',openStatus:''})
    void perform('draft',async signal=>{
      const final=await call('omniConfirm',{token},signal)
      signal.throwIfAborted()
      if(!Array.isArray(final?.changes)||!final.changes.length||final.changes.some(c=>c.status==='pending'))throw new Error('UNKNOWN')
      commit({confirming:false,result:{...pending,...final,token:undefined}})
    },e=>{
      const rejected=['STALE_CHANGE','READ_ONLY'].includes(e.message)
      const reason=e.message==='STALE_CHANGE'?t('确认已过期，请调整要求后重新查看修改。','Confirmation expired. Return to the task and review again.'):
        rejected?explain(e,'ACCESS_DENIED'):t('写入结果不明，请打开原件逐项核对。系统不会自动重试。','Write status unknown. Check the original before editing again. No automatic retry.')
      commit({confirming:false,result:{...pending,message:reason,
        changes:pending.changes.map(c=>c.status==='pending'?{...c,status:rejected?'failed':'unknown'}:c)}})
    })
  }
  function compare(){
    if(current().busy||!v.result?.comparison)return
    commit({error:'',comparing:true})
    void perform('draft',async signal=>{
      const {rows}=await call('compare',{token:v.result.comparison},signal)
      signal.throwIfAborted()
      const {title,body}=v.result.compareColumns
      const submitted=Object.create(null)
      for(const row of rows){
        submitted[title+row.id]=row.title
        submitted[body+row.id]=row.body
      }
      commit({submitted,comparing:false})
    },()=>commit({comparing:false,error:t('无法核实交稿版本或表格结构。修改明细已保留。','Could not verify the submitted version. Edit details are unchanged.')}))
  }

  return <DingTask english={english} value={enriched} onChange={change} onSearch={search} onHome={onHome}
    call={call} onView={viewOriginal} onClear={clear} onRecent={recent} onChoose={choose} onAsOf={asOf=>{if(asOf!==v.asOf)reload({asOf})}}
    onToggle={key=>commit({excluded:v.excluded.includes(key)?v.excluded.filter(k=>k!==key):[...v.excluded,key]})}
    onRetry={which=>which==='source'?lookup():evidence(which==='history')}
    onOnlineTab={tab=>{commit({tab,tabProblem:'',error:'',autoTab:undefined});lookup()}}
    onSheet={sheet=>{commit({sheet,tabProblem:'',error:''});metadata()}}
    onForm={selectVersion}
    onOriginal={()=>{savedTargets.current.delete(targetKey(v));commit({copy:null,error:'',openStatus:''});metadata()}}
    onEdit={edit} onOpen={openCopy} onConfirm={confirm} onCompare={compare}
    onReturn={()=>commit({result:null,error:'',openStatus:'',submitted:null})} />
}
