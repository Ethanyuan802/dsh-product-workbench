import * as React from 'react'
import { Icon, Modal } from './common.jsx'
import { validRelativePath } from './workflows.js'
import styles from './fill-source.css'

const periods = [7, 30, 90, 180]

function searchIssue(reason, t) {
  switch (reason) {
    case 'NO_SESSION': return t('当前项目尚未连接会话，可返回项目首页重试或手动录入。', 'No project session is available. Reopen the project or enter a notice manually.')
    case 'ACCESS_DENIED': return t('当前账号无权读取通知，可手动录入。', 'This account cannot read notices. You can enter a notice manually.')
    case 'UNAVAILABLE': return t('搜索暂不可用，可手动粘贴通知。', 'Search is unavailable. You can paste a notice manually.')
    case 'ding-query': return t('请输入 1 至 80 个字符的关键词，包含文字或数字。', 'Enter 1–80 characters, including a letter or number.')
    case 'ding-days': return t('请重新选择搜索时间。', 'Please select a search period.')
    case 'ding-auth': return t('请先登录并授权钉钉，或手动粘贴通知。', 'Sign in to DingTalk and authorize access, or paste the notice manually.')
    case 'ding-unavailable': return t('钉钉未连接，可手动粘贴通知。', 'DingTalk is not connected. You can paste a notice manually.')
    case 'ding-timeout': return t('搜索超时，请缩短时间范围或手动录入。', 'Search timed out. Shorten the period or enter the notice manually.')
    default: return t('未能读取钉钉消息，请重试或手动录入。', 'Could not read DingTalk messages. Retry or enter the notice manually.')
  }
}

import { FillGrid } from './fill-grid.jsx'
import { FillMaterials } from './fill-materials.jsx'

const idle = { autoItems:[],autoKeys:[],discovery:null,discoveryId:'' }
const blank = { ...idle, form:'',formVersion:'',sheet:'',sheets:[],grid:null,rows:[],module:'',selection:undefined,job:null,issue:'' }
const fresh = { ...blank,notice:'',noticeTime:'',noticeSource:'',notificationId:'',requirement:'',asOf:'',refs:[],refVersions:{},
  omittedKeys:[],task:null,formRoot:'',forms:[],template:null,partial:false,previewing:false,variantsRoot:'',previous:null }
const isRemote = v => v.formVersion.startsWith('ding:')
const job = (kind,params={}) => ({kind,...params})
const group = (v,rows) => v.grid?.rows.find(row=>row.id===rows[0])?.module || ''
const params = ({notificationId,notice,asOf,requirement})=>({notificationId,notice,asOf,requirement})
const scoped = (v,module) => ({ ...idle,discoveryId:v.formRoot || '',module,job:isRemote(v)?job('materials'):null,issue:'' })
function templateFields(result,previewing=false) {
  const template=result.template
  return { ...blank, template, forms:result.forms||[], formRoot:result.discoveryId, previewing,
    ...(template?{form:template.path,formVersion:template.version,job:job('inspect')}:{issue:result.forms?.length?'variants':'missing'}) }
}
function oneModule(grid,ids) {
  if(!ids?.length||ids.length>80||ids.some((id,i)=>id!==ids[0]+i))return false
  const rows=ids.map(id=>grid?.rows.find(r=>r.id===id&&r.selectable))
  return rows.every(r=>!!r&&r.moduleId===rows[0].moduleId&&r.module===rows[0].module)
}
function inspecting(value,info) {
  const {sheet,sheets,grid}=info
  if(!grid || !Array.isArray(grid.rows) || !sheets.some(s=>s.name===sheet)) throw new Error('RESULT')
  const prev=value.previous
  const rows=prev && prev.fingerprint && prev.fingerprint===value.template?.fingerprint && prev.sheet===sheet &&
    oneModule(grid,prev.rows)&&(!prev.targets||prev.targets.length===2*prev.rows.length&&prev.rows.every(id=>
      prev.targets.includes(grid.columns.title+id)&&prev.targets.includes(grid.columns.body+id)))?prev.rows:[]
  const fields={sheet,sheets,grid,rows,previous:null}
  return {...fields,...scoped(value,group(fields,rows)),...(value.previewing?{job:null}:{})}
}

// The phase object is the identity of this operation. A new search, source,
// cutoff, module or sheet invalidates every response from the previous one.
function useTaskLookup(v,update,onDiscover,onInspect) {
  const work=v.job
  React.useEffect(()=>{
    if(!work || v.stage==='ding')return
    const ctl=new AbortController(), {signal}=ctl
    const commit=patch=>update(now=>!signal.aborted && now.job===work && now.stage!=='ding'?patch(now):null)
    // A switch of cutoff/module cancels the client wait, but an earlier
    // read can still occupy a host slot. Only retry a rejected material read.
    const delays=[500,1000,2000]
    let retries=0
    const lookup=async()=>{
      if(signal.aborted)return
      try{
        if(work.kind==='forms'){
          const data=await onDiscover({...params(v),phase:'forms',...(work.key?{formKey:work.key,discoveryId:v.variantsRoot}:{})},signal)
          commit(now=>{
            const previous=now.previous
            const keep=previous?.fingerprint && data.template?.fingerprint===previous.fingerprint
            return {...templateFields(data,!!work.key),variantsRoot:work.key?now.variantsRoot:data.discoveryId,
              sheet:keep?previous.sheet:'',previous:keep?previous:null,formPartial:!!data.partial}
          })
        }else if(work.kind==='inspect'){
          const response=await onInspect({form:v.form,formVersion:v.formVersion,sheet:v.sheet,notice:v.notice},signal)
          commit(now=>inspecting(now,response))
        }else if(work.kind==='materials'){
          const data=await onDiscover({...params(v),phase:'materials',sheet:v.sheet,module:v.module,
            discoveryId:v.formRoot,formVersion:v.formVersion},signal)
          if(!data.discoveryId || data.template?.version!==v.formVersion || !Array.isArray(data.items))throw new Error('DISCOVERY')
          commit(now=>{
            const autoItems=data.items
            const autoKeys=autoItems.filter(x=>!x.excluded && !now.omittedKeys.includes(x.key)).map(x=>x.key).slice(0,6)
            return {job:null,issue:'',autoItems,autoKeys,discoveryId:data.discoveryId,
              discovery:{partial:!!(data.partial||now.partial),summary:data.summary,cutoff:data.cutoff,template:now.template}}
          })
        }
      }catch(err){
        if(signal.aborted)return
        if(work.kind==='materials' && err?.message==='BUSY' && retries<delays.length){
          timer=setTimeout(lookup,delays[retries++])
          return
        }
        commit(now=>({job:null,issue:work.kind==='materials'&&err?.message==='DISCOVERY'?'expired':work.kind,
          failure:err?.message,discovery:{failed:true,template:now.template}}))
      }
    }
    let timer=setTimeout(lookup,work.kind==='materials'?(v.module?200:650):0)
    return ()=>{clearTimeout(timer);ctl.abort()}
  },[v.stage,work])
}

function Finder({ t,v,update,busy,onSearch,choose,manual }) {
  const [state,set]=React.useState({})
  const active=React.useRef()
  React.useEffect(()=>()=>active.current?.abort(),[])
  const change=patch=>{active.current?.abort();set({});update(patch)}
  async function search(event) {
    event.preventDefault()
    if(state.pending||busy)return
    const q=v.query.trim()
    if(!/[\p{L}\p{N}]/u.test(q)||q.length>80||/[\p{Cc}\p{Cf}]/u.test(q))return set({issue:'ding-query'})
    const controller=active.current=new AbortController()
    set({pending:true})
    try{
      const page=await onSearch({query:q,days:v.days},controller.signal)
      if(controller.signal.aborted)return
      if(!Array.isArray(page?.items))throw Error('ding-search')
      const items=page.items.filter(item=>item.id&&item.text)
      if(items.length===1){choose(items[0],page.partial);return}
      set({items,partial:page.partial})
    }catch(e){if(!controller.signal.aborted)set({issue:e?.details?.reason||e?.message||'ding-search'})}
  }
  return <section className="pm-ft-find">
    <h1>{t('你要填哪份表？','Which form do you need?')}</h1>
    <p className="pm-muted">{t('搜任务名、项目名或附件名，自动关联通知、原表、历史材料和进展。','Search for a task, project or attachment to find the instructions, form and relevant updates.')}</p>
    <form onSubmit={search}>
      <input type="search" aria-label={t('搜钉钉填报任务','Search DingTalk tasks')} value={v.query}
        placeholder={t('搜钉钉填报任务，如服务清单','Search DingTalk tasks')} maxLength={80} disabled={busy} onChange={e=>change({query:e.target.value})}/>
      <select value={v.days} aria-label={t('搜索时间','Search period')} disabled={busy} onChange={e=>change({days:Number(e.target.value)})}>
        {periods.map(d=><option key={d} value={d}>{t('近 '+d+' 天','Last '+d+' days')}</option>)}
      </select>
      <button type="submit" className="pm-primary" disabled={state.pending||busy}>{state.pending?t('查找中…','Searching…'):t('找任务','Find tasks')}</button>
    </form>
    <div className="pm-row pm-spread pm-muted"><span>{state.pending?t('正在核对通知和原表…','Matching requests and forms…'):t('仅检索当前钉钉账号可访问的内容。','Search is limited to your DingTalk account.')}</span>
      <button className="pm-link" disabled={busy} onClick={manual}>{t('手动录入','Enter manually')} <Icon name="right" size={14}/></button></div>
    <div role="status">
      {state.issue&&<p className="pm-warning">{searchIssue(state.issue,t)}</p>}
      {state.partial&&<p className="pm-muted">{t('检索结果可能不完整，请核对项目和批次。','Results may be partial. Check the project and period.')}</p>}
      {state.items?.length===0&&<p>{t('没有找到可识别的填报任务。可换关键词、扩大时间范围或手动录入。','No matching task. Try a different keyword, widen the date range or enter the task manually.')}</p>}
    </div>
    {state.items?.map((item,index)=><button className="pm-ft-option" key={item.id} disabled={busy} onClick={()=>choose(item,state.partial)}>
      <span><b>{index+1}. {item.taskTitle||item.title}</b><small>{[item.time,item.templateName].filter(Boolean).join(' · ')}</small><small>{item.text}</small></span>
      <span className="pm-link">{t('查看任务','Open task')} <Icon name="right" size={15}/></span></button>)}
  </section>
}

function eventType(kind,t){
  return ({notice:t('发起填报','Request'),template:t('原表附件','Form'),reminder:t('填报提醒','Reminder'),return:t('本人回传，仅供对照','Your reply, excluded')})[kind]
}
function TaskInfo({t,v,close}){
  return <Modal title={t('任务详情','Task details')} close={close} closeLabel={t('关闭','Close')}>
    <h3>{v.task?.taskTitle}</h3>
    {v.task?.events?.map((event,i)=><div key={i} className="pm-ft-event">
      <b>{eventType(event.kind,t)}</b> <small className="pm-muted">{event.time}</small>
      <p dir="auto">{event.kind==='notice'?v.notice:event.title}</p>
    </div>)}
    {v.form&&<div className="pm-ft-event"><b>{t('本次原表','Current workbook')}</b>
      <p>{isRemote(v)?v.template?.name:t('项目文件 · ','Project file · ')+v.form}</p></div>}
    {v.partial&&<p className="pm-muted">{t('搜索结果可能不完整。','Search results may be incomplete.')}</p>}
  </Modal>
}

function blocker({v,busy,stale,outdated,loading,t}) {
  if(busy)return [t('工作台正在处理，请稍候…','Processing, please wait…')]
  const kind=v.job?.kind
  if(kind==='forms')return [t('正在查找通知对应的原表…','Looking up the original workbook…')]
  if(kind==='inspect')return [t('正在读取工作表…','Reading the worksheet…')]
  if(v.issue==='forms'||v.issue==='expired')return [t('读取原表失败或任务已过期。','The form is unavailable or the task expired.'),'refresh',t('重新查找','Retry')]
  if(outdated||v.issue==='inspect')return [t('原表已变更或无法打开。','The workbook changed or cannot be opened.'),'refresh',t('刷新原表','Refresh')]
  if(v.previewing)return [t('请确认使用当前预览的版本。','Confirm the previewed version.'),'use',t('用这份','Use this version')]
  if(!v.form){
    if(v.forms.length>1)return [t('有多个原表版本，请先预览并选择。','Preview and choose one of the versions.'),'forms',t('选择原表','Select a form')]
    return [v.asOf?t('复盘时间前未找到可核实的原表。','No verified form before this cutoff.'):v.notificationId?t('没找到对应的原表。','No original workbook found.'):t('请从项目中选择 Excel 原表。','Select a workbook in this project.'),
      v.notificationId?'refresh':'forms',v.notificationId?t('重新查找','Retry'):t('选择原表','Choose workbook')]
  }
  if(!v.grid?.rows.some(r=>r.selectable))return [t('本页没有可安全拟填的区域。请换表或工作表。','No eligible cells. Change the workbook or worksheet.'),'forms',t('更换原表','Change workbook')]
  if(!v.rows.length)return [t('还没选负责范围。点表中的模块名，或勾选行号。','Select a module or check the row numbers.'),'pick',t('选择模块','Choose module')]
  if(!oneModule(v.grid,v.rows))return [t('请选择同一模块内连续的行，最多 80 行。','Choose up to 80 consecutive rows in one module.'),'clear',t('重选范围','Reselect')]
  if(v.task?.requirementMissing&&!v.requirement.trim()||!v.notice.trim()&&!v.requirement.trim())return [t('缺少填报要求，请补充要填什么。','Add the missing instructions.'),'details',t('补充要求','Add instructions')]
  if(v.notice.length>4000||v.requirement.length>2000)return [t('通知或工作要求过长，请精简。','Shorten your instructions.'),'details',t('修改','Edit')]
  if(loading&&!isRemote(v))return [t('正在读取项目文件…','Loading project files…')]
  if(stale.length)return [t('有参考文件已变更，请移除或重新选择。','A reference changed. Remove or reselect it.'),'stale',t('移除失效文件','Remove missing files')]
  if(kind==='materials')return [t('正在匹配历史材料和进展，可先调整选区。','Matching sources. You can adjust the selection.'),'skip',t('只用现有材料','Continue without matches')]
  if(v.issue==='materials' && v.failure==='BUSY')return [t('还有材料正在读取，选区已保留。请稍后重试查找。','Other sources are still loading. Your selection is saved. Retry shortly.'),'skip',t('只用现有材料','Use available sources')]
  if(v.issue==='materials' && v.failure==='ding-auth')return [t('钉钉读取授权不可用，请登录后重试查找。','Please sign in to DingTalk and retry.'),'skip',t('只用现有材料','Use available sources')]
  if(v.issue==='materials')return [t('材料查找未完成，已保留选区。','Sources unavailable. Your selection is saved.'),'skip',t('只用现有材料','Use available sources')]
  return null
}


export function FillSource({value,onTasks,onChange,files=[],onHome,onReview,onSearch,onStart,onDiscover,onInspect,
  english,busy,error,project,loading,limited,onRefresh}) {
  const t=(zh,en)=>english?en:zh
  const [popup,setPopup]=React.useState('')
  const v={...fresh,query:'',days:180,...value}
  const latest=React.useRef(v)
  const panel=React.useRef(null)
  latest.current=v
  function update(patch){
    const fields=typeof patch==='function'?patch(latest.current):patch
    if(!fields)return
    latest.current={...latest.current,...fields}
    onChange(latest.current)
  }
  useTaskLookup(v,update,onDiscover,onInspect)
  const find=v.stage==='ding'
  React.useLayoutEffect(()=>{panel.current?.closest('.product-pm-home')?.scrollTo?.(0,0)},[find])
  function choose(task,partial){
    update({...fresh,stage:'sources',task,partial,notice:task.text,noticeTime:task.time,
      noticeSource:task.source,notificationId:task.id,job:job('forms')})
  }
  const local=files.filter(f=>validRelativePath(f?.path)&&!/[\\/]/.test(f.path)&&!/^~\$/.test(f.path)&&f.version)
  const localForms=local.filter(f=>/\.xlsx$/i.test(f.path))
  const outdated=v.form&&!isRemote(v)&&!loading&&!local.some(f=>f.path===v.form&&f.version===v.formVersion)
  const stale=loading?[]:v.refs.filter(path=>!local.some(f=>f.path===path&&f.version===v.refVersions[path]))
  function projectFile(f){
    if(!f||v.asOf)return
    update({...blank,template:null,previous:null,previewing:false,form:f.path,formVersion:f.version,formRoot:'',
      refs:v.refs.filter(p=>p!==f.path),job:job('inspect')})
    setPopup('')
  }
  function getForms(asOf=v.asOf){
    const previous=v.template?{fingerprint:v.template.fingerprint,sheet:v.sheet,rows:v.rows}:v.previous
    update({...blank,asOf,extraText:'',previous,template:null,forms:[],formRoot:'',variantsRoot:'',previewing:false,
      ...(asOf?{refs:[],refVersions:{}}:{}),job:job('forms')})
  }
  function onRows(list){
    const rows=[...new Set(list)].sort((a,b)=>a-b)
    const module=group(v,rows)
    update({rows,...(v.module!==module?scoped(v,module):{})})
  }
  function refresh(){
    if(v.notificationId&&(!v.form||isRemote(v)))getForms()
    else {onRefresh?.();setPopup('forms')}
  }
  const pickVariant=key=>{
    setPopup('')
    update({...blank,previous:null,template:null,formRoot:'',previewing:false,job:job('forms',{key})})
  }
  const handlers={clear:()=>onRows([]),pick:()=>setPopup('pick'),details:()=>setPopup('details'),
    forms:()=>setPopup('forms'),refresh,use:()=>update({...scoped(v,''),previewing:false}),
    stale:()=>update({refs:v.refs.filter(p=>!stale.includes(p))}),
    skip:()=>update({...idle,job:null,issue:'',discoveryId:v.formRoot,discovery:{skipped:true,template:v.template}})}
  const retry=()=>{
    if(v.issue==='expired'||!v.form)return refresh()
    if(isRemote(v))update(scoped(v,v.module))
    else if(v.notificationId)getForms()
  }
  const pending=!!v.job
  const blocked=blocker({v,busy,stale,outdated,loading,t})
  const materialProps={t,value:v,update,files:local,loading,limited,onRefresh,locked:busy,pending,onRetry:retry,
    onCutoff:getForms,moduleName:v.module,stale}
  const ids=v.rows, columns=v.grid?.columns, first=ids[0]
  const writable=v.grid?.rows.filter(row=>ids.includes(row.id)).reduce((n,r)=>n+[r.titleState,r.bodyState].filter(s=>s==='blank'||s==='placeholder').length,0)||0
  const range=ids.some((id,i)=>id!==ids[0]+i)?t('已选 '+ids.length+' 行，范围不连续',ids.length+' non-contiguous rows'):first&&columns?columns.title+first+':'+columns.body+ids.at(-1):''
  function start(){
    if(blocked||!oneModule(v.grid,ids))return
    onStart({...v,selection:{title:columns.title,body:columns.body,rows:ids}})
  }
  const home=onTasks||(()=>update({stage:'ding'}))
  const close=()=>setPopup('')
  const readOnly=t('原表只读','Read-only original')
  const noForm=v.forms.length>1?t('有多个版本，请先看表再选择','Preview the versions before choosing'):v.notificationId?
    t('暂未找到可用原表','No usable workbook yet'):t('选择项目中的 Excel 原表','Select an Excel workbook')
  const options=<div className="pm-ft-options">
    {v.forms.map(item=><button key={item.key} className="pm-ft-option" disabled={busy||pending} onClick={()=>pickVariant(item.key)}>
      <span><b>{item.name}</b><small>{item.date}</small></span><span className="pm-link">{t('预览','Preview')}</span>
    </button>)}
    {!v.asOf&&<>
      <div className="pm-row pm-spread"><strong>{t('项目文件','Project files')} · {project}</strong>
        <button type="button" className="pm-link" onClick={onRefresh} disabled={loading||busy}>{t('刷新','Refresh')}</button></div>
      {localForms.map(f=><button className="pm-ft-option" key={f.path} disabled={busy} onClick={()=>projectFile(f)}>
        <span>{f.path}</span><span className="pm-link">{t('看表','Open')}</span></button>)}
      {!localForms.length&&<p className="pm-muted">{t('把 .xlsx 文件放入当前项目后点刷新。','Add an .xlsx file to this project and refresh.')}</p>}
    </>}
    {v.notificationId&&<button type="button" className="pm-link" disabled={busy} onClick={()=>{close();getForms()}}>{t('重新查找钉钉原表','Find the original again')}</button>}
  </div>
  const modules=new Map()
  for(const row of v.grid?.rows||[]){
    if(!row.selectable)continue
    if(!modules.has(row.moduleId))modules.set(row.moduleId,{name:row.module,ids:[]})
    modules.get(row.moduleId).ids.push(row.id)
  }
  const instructions=v.notice.replace(/\s+/gu,' ').split(/[。！!]/u)
  const summary=instructions.filter(line=>/请|拆解|填写|填报|报送|截至|截止|限于|要求|需.{0,16}交/u.test(line)).join('。')
  const hasReturn=v.task?.events?.some(x=>x.kind==='return')
  const selectNew=()=>update({...fresh,stage:'sources'})
  const prompt=(!v.notificationId||v.task?.requirementMissing)
  return <div className="pm-fs pm-ft" ref={panel}>
    <style>{styles}</style>
    <div className="pm-ft-nav pm-row pm-spread">
      <button type="button" disabled={busy} onClick={onHome}>← {t('项目首页','Project home')}</button>
      {!find&&<button type="button" className="pm-link" disabled={busy} onClick={home}>
        <Icon name="search" size={15}/>{t('重新找任务','Search again')}{v.query?' · '+v.query:''}</button>}
      {find&&v.form&&<button type="button" className="pm-link" disabled={busy} onClick={()=>update({stage:'sources'})}>{t('返回当前表格','Return to form')}</button>}
      {onReview&&<button type="button" disabled={busy} className="pm-link" onClick={onReview}>{t('继续核对','Resume review')}</button>}
    </div>
    {find?<><Finder {...{t,v,update,busy,onSearch,choose}} manual={selectNew}/>
      {error&&<p className="pm-warning" role="alert">{error}</p>}</>:<>
      <div className="pm-ft-intro">
        <div><div className="pm-row"><h1>{v.task?.taskTitle?.replace(/^(?:X{2,}|×{2,})项目/iu,'')||t('填表格','Fill a form')}</h1>
        {hasReturn&&<span className="pm-ft-record">{t('有回传记录','Reply found')}</span>}</div>
        {v.task&&!v.task.requirementMissing&&<p dir="auto">{v.task.summary||summary||v.notice}</p>}</div>
        <div className="pm-row">
          {v.task&&<button type="button" className="pm-link" onClick={()=>setPopup('timeline')}>{v.noticeTime.slice(0,10)} · {t('任务详情','Task details')} ›</button>}
          <div className="pm-ft-narrow"><FillMaterials {...materialProps} compact/></div>
        </div>
      </div>
      {prompt&&<div className="pm-ft-note">
        {!v.notificationId&&<label>{t('通知内容','Notice')}<textarea maxLength={4000} rows={2} value={v.notice} disabled={busy}
          onChange={e=>update({notice:e.target.value,...(v.form?{rows:[],module:'',grid:null,job:job('inspect')}:{})})}/></label>}
        <label>{t('工作要求','Instructions')}<textarea maxLength={2000} rows={2} value={v.requirement} disabled={busy}
          placeholder={t('说明要填什么，范围直接在表中选','Describe the content and select the rows in the table')} onChange={e=>update({requirement:e.target.value})}/></label>
      </div>}
      {!!v.extraText&&<details><summary>{t('已带入补充原文，可修改或清空','Additional text included. Edit or clear it.')}</summary>
        <textarea maxLength={6000} aria-label={t('补充原文','Additional text')} rows={3} disabled={busy} value={v.extraText} onChange={e=>update({extraText:e.target.value})}/></details>}
      <div className="pm-ft-columns">
        <div className="pm-ft-main">
          {v.grid&&!outdated?<><FillGrid {...{grid:v.grid,rows:ids,onRows:v.previewing?undefined:onRows,english,sheets:v.sheets,sheet:v.sheet}} disabled={busy}
            formName={v.template?.name||v.form}
            onSheet={sheet=>update({...idle,sheet,grid:null,rows:[],module:'',job:job('inspect'),issue:''})} onRefresh={refresh}/>
            <div className="pm-row pm-spread pm-ft-links">
              <button type="button" disabled={busy} onClick={handlers.forms}>{t('更换原表','Change workbook')}</button>
              {!prompt&&<button type="button" disabled={busy} onClick={handlers.details}>{v.requirement?t('已补充工作要求','Edit instructions'):t('补充要求（选填）','Optional instructions')}</button>}
              {v.notificationId&&!isRemote(v)&&<span className="pm-muted">{t('项目文件，未核实发送时间','Project file, date unverified')}</span>}
            </div></>:<section className="pm-ft-box">
              <h2>{pending?blocked?.[0]:outdated||v.issue==='inspect'?t('请检查原表或选择其他文件','Check the workbook or choose another file'):noForm}</h2>
              {!pending&&options}
            </section>}
        </div>
        <div className="pm-ft-wide"><FillMaterials {...materialProps}/></div>
      </div>
      <footer className="pm-ft-bar">
        <div className="pm-ft-status" aria-live="polite" role="status">
          {error&&<div className="pm-ft-error">{error} {t('选区已保留。','Selection retained.')}</div>}
          <div className="pm-row"><strong id="pm-ft-reason">{blocked?.[0]||[v.module,ids.length+t(' 行',' rows'),writable+t(' 格',' cells')].join(' · ')}</strong>
            {blocked?.[1]&&<button type="button" className="pm-link" onClick={handlers[blocked[1]]}>{blocked[2]}</button>}
            {v.issue==='materials'&&<button className="pm-link" onClick={retry}>{t('重试查找','Retry lookup')}</button>}
            {!!first&&!busy&&blocked?.[1]!=='clear'&&<button type="button" className="pm-link" onClick={handlers.clear}>{t('清空选区','Clear')}</button>}
          </div>
          <small className="pm-muted">{[range&&v.sheet+' · '+range,!pending&&t('参考材料 '+(v.autoKeys.length+v.refs.length)+' 份',(v.autoKeys.length+v.refs.length)+' sources'),readOnly,
            !blocked&&t('由 Harness 默认模型拟填','Uses the default Harness model')].filter(Boolean).join('　')}</small>
        </div>
        <button type="button" className="pm-primary" aria-describedby="pm-ft-reason" disabled={!!blocked} onClick={start}>
          {busy?t('处理中…','Processing…'):error?t('重试生成','Retry generation'):t('生成核对稿','Generate draft')} <Icon name="right" size={16}/></button>
      </footer>
    </>}
    {popup==='timeline'&&<TaskInfo {...{t,v,close}}/>}
    {popup&&popup!=='timeline'&&<Modal title={popup==='forms'?t('选择原表','Choose workbook'):popup==='pick'?t('选择负责模块','Choose module'):t('工作要求','Instructions')} close={close} closeLabel={t('关闭','Close')}>
      {popup==='forms'?options:popup==='pick'?[...modules].map(([id,m])=><button className="pm-ft-option" key={id} onClick={()=>{onRows(m.ids);close()}}>
        <b>{m.name}</b><span>{m.ids.length+t(' 行',' rows')}</span></button>):<>
        <textarea disabled={busy} rows={4} aria-label={t('工作要求','Instructions')} maxLength={2000} value={v.requirement} onChange={e=>update({requirement:e.target.value})}/>
        <button type="button" className="pm-primary" onClick={close}>{t('完成','Done')}</button></>}
    </Modal>}
  </div>
}

