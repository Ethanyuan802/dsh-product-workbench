import * as React from 'react'
import { Icon } from './common.jsx'
import { DingIcon, HomeIcon, FileIcon } from './project-home-icons.jsx'
import { DingResult } from './ding-result.jsx'
import styles from './ding-task.css'

const dates = [7,30,90,180]
const titleOf=task=>task.taskTitle||task.title||task.templateName
const typeName=(task,t)=>task.onlineProvider==='tencent'?t('腾讯文档','Tencent Docs'):
  ({word:'Word',ppt:'PPT',excel:'Excel',adoc:t('在线文档','Online document'),axls:t('在线表格','Online sheet'),
    able:t('AI 表格','AI table'),online:t('在线文档','Online document')})[task.onlineType||task.kind]||t('其他格式','Other file')
const locked=v=>v.busy==='draft'||v.busy==='open'

function Hints({v,t}){
  const [first,...rest]=v.hints
  if(!rest.length||!v.tasks?.length)return <>{v.hints.map((hint,i)=><p key={i}>{hint}</p>)}</>
  return <details className="dt-hint-list" key={v.searched||'recent'}>
    <summary data-ding="hint-details">{first} <span>{t('另 '+rest.length+' 条',rest.length+' more')}</span></summary>
    {rest.map((hint,i)=><p key={i}>{hint}</p>)}
  </details>
}

function Search({v,t,onChange,onSearch,onClear}){
  const hasInput=!!v.query?.trim()
  const searching=v.busy==='search'
  const disabled=searching||locked(v)
  const [more,setMore]=React.useState(false)
  const hint=searching?t('正在检索会话附件和在线文档…','Searching attachments and online documents…'):
    !hasInput?'':
    v.busy==='draft'?t('当前操作完成后可再次查找。','Wait for this edit to finish.'):
    v.busy==='open'?t('正在打开文件…','Opening file…'):
    v.searched&&(v.query!==v.searched||v.period!==v.days)?t('点“查找”更新结果。','Search to update results.'):''
  return <>
    <h1><DingIcon/>{t('从钉钉找任务','Find tasks in DingTalk')}</h1>
    <form className="dt-searchbox" onSubmit={e=>{e.preventDefault();if(hasInput&&!disabled)onSearch()}}>
      <div className="dt-query">
        <label><HomeIcon name="search" /><input data-ding="query" disabled={v.busy==='draft'} type="search" maxLength={80}
          aria-label={t('搜索钉钉任务','Search DingTalk tasks')} value={v.query||''}
          placeholder={t('搜文件名、项目、发送人或通知内容','File name, project, sender or notice')}
          onChange={e=>onChange({query:e.target.value})}/></label>
        {v.query&&<button type="button" data-ding="clear" className="pm-link" disabled={locked(v)}
          onClick={()=>onClear()}>{t('清空','Clear')}</button>}
        <button type="button" data-ding="more" aria-expanded={more} className="pm-link" onClick={()=>setMore(!more)}>
          {t('更多','More')}{(v.days||180)!==180&&' · '+v.days+t('天','d')}<span aria-hidden="true">{more?'▴':'▾'}</span></button>
        <button type="submit" className="pm-primary" data-ding="search" disabled={disabled||!hasInput} aria-describedby="dt-search-hint">
          {searching?t('查找中…','Searching…'):t('查找','Search')}</button>
      </div>
      {more&&<label className="dt-period-filter">{t('搜索时间','Search period')}
        <select data-ding="days" disabled={v.busy==='draft'} value={v.days||180} onChange={e=>onChange({days:Number(e.target.value)})}>
          {dates.map(n=><option value={n} key={n}>{t('近 '+n+' 天','Last '+n+' days')}</option>)}
        </select>
      </label>}
    </form>
    <div id="dt-search-hint" className="pm-muted" role="status">{hint}</div>
    {!v.task&&v.error&&<div className="pm-warning" role="alert">{v.error}</div>}
    {!v.recent&&v.tasks?.length===0&&!searching&&!v.error&&!v.hints?.length&&<div className="dt-empty" role="status">
      <strong>{t('近 '+v.period+' 天未找到可定位的文件','No identifiable file in the last '+v.period+' days')}</strong>
      <p>{t('可改搜文件名的一部分、发送人，或在“更多”中调整时间。','Try a partial name, sender or change the date range under More.')}</p>
    </div>}
    {!v.recent&&!searching&&(!!v.hints?.length||v.partial)&&<div className="dt-limit dt-hints" role="status" data-ding="hints">
      {v.hints?.length?<Hints v={v} t={t}/>:
        t('部分结果未能加载，请缩小日期范围或改用文件名查找。','Some results are missing. Narrow the date range or search by file name.')}
    </div>}
  </>
}

function Problem({t,v,name,message,onRetry}) {
  return <div className="dt-problem" role="status">
    <span>{message}</span>
    {onRetry&&<button className="pm-link" type="button" data-ding="retry" data-for={name} disabled={!!v.busy}
      onClick={()=>onRetry(name)}><Icon name="refresh" size={14}/>{t('重试','Retry')}</button>}
  </div>
}

function Period({v,t,onAsOf}) {
  const events=v.task.events||[]
  const sent=events.find(e=>e.kind==='return')?.time
  const previous=sent&&Date.parse(sent.replace(' ','T')+':00Z')
  const before=events.filter(e=>e.kind==='reminder'&&e.time<sent).at(-1)?.time||
    (Number.isFinite(previous)?new Date(previous-60000).toISOString().slice(0,16).replace('T',' '):'')
  const [custom,setCustom]=React.useState(false)
  const [date,setDate]=React.useState('')
  const apply=when=>{setCustom(false);onAsOf(when)}
  return <div className="dt-period">
    <div role="group" aria-label={t('材料时间范围','Source period')}>
      <button type="button" data-ding="latest" disabled={v.busy==='draft'||v.busy==='open'} aria-pressed={!custom&&!v.asOf}
        onClick={()=>apply('')}>{t('查最新','Latest')}</button>
      {before&&before>=v.task.time&&<button type="button" data-ding="before" disabled={v.busy==='draft'||v.busy==='open'} aria-pressed={!custom&&before===v.asOf}
        onClick={()=>apply(before)}>{t('交稿前','Before submission')}</button>}
      <button type="button" data-ding="custom" disabled={v.busy==='draft'||v.busy==='open'} aria-expanded={custom}
        aria-pressed={custom||!!v.asOf&&v.asOf!==before} onClick={()=>{setDate((v.asOf||'').replace(' ','T'));setCustom(!custom)}}>
        {t('自定义','Custom')}</button>
    </div>
    {custom&&<form className="dt-custom" onSubmit={e=>{e.preventDefault();if(date)apply(date.replace('T',' '))}}>
      <input type="datetime-local" step={60} required data-ding="as-of" aria-label={t('截至时间','Cutoff')}
        value={date} onChange={e=>setDate(e.target.value)}/>
      <button type="submit" className="pm-link" disabled={!date||v.busy==='draft'}>{t('应用','Apply')}</button>
    </form>}
    {custom&&!date&&<small>{t('请选择截止时间后应用。','Choose a cutoff to apply.')}</small>}
    {v.asOf&&<small>{t('截至 ','Through ')}{v.asOf}</small>}
  </div>
}

function Sources(props) {
  const {v,t,onToggle,onAsOf,onRetry}=props
  const list=v.evidence?.items||[]
  const off=item=>item.excluded||v.excluded?.includes(item.key)
  const progress=v.loadingEvidence
  const warnings=v.evidence?.warnings||[]
  const historyCount=list.filter(i=>i.kind==='history'&&!off(i)).length
  const progressCount=list.filter(i=>i.kind==='progress'&&!off(i)).length
  const metadata=v.task.events?.filter(e=>e.kind==='reminder'||e.kind==='return')||[]
  return <aside className="dt-sources dt-panel" aria-label={t('任务依据','Task sources')}>
    <div className="dt-grouphead">
      <h2>{t('任务依据','Task sources')}</h2>
      {!!list.length&&<span>{t('历史 '+historyCount+' · 进展 '+progressCount,'History '+historyCount+' · Updates '+progressCount)}</span>}
    </div>
    {onAsOf&&<Period {...props}/>}
    <section className="dt-source-group">
      <h3>{t('任务通知','Request')}</h3>
      {v.task.text&&!v.task.requirementMissing?<details><summary>{[v.task.source||t('钉钉','DingTalk'),v.task.events?.find(e=>e.kind==='notice')?.time].filter(Boolean).join(' · ')}</summary>
        <p dir="auto">{v.task.text}</p>
        {v.task.attachmentNames?.map((name,i)=><small key={i}><bdi>{name}</bdi></small>)}
      </details>:<small>{t('仅找到原件，请核对修改要求。','Only attachments found. Check the instructions.')}</small>}
      {metadata.map((e,i)=><small key={i}>{e.kind==='return'?t('本人交稿，仅供对照','Your submission, excluded'):t('提醒','Reminder')} · {e.time}</small>)}
    </section>
    {!!v.evidence?.metadata?.length&&<section className="dt-source-group">
      <h3>{t('相关附件','Related files')} · {v.evidence.metadata.length}</h3>
      {v.evidence.metadata.map((item,i)=><small key={i}><bdi>{item.name}</bdi> · {item.date}</small>)}
      {!v.readHistory&&<button type="button" className="pm-link" data-ding="read-history" disabled={!!v.busy||progress}
        onClick={()=>onRetry('history')}>{t('读取历史附件摘录','Read excerpts from related files')}</button>}
    </section>}
    {v.materialError?<Problem {...props} message={v.materialError} name="evidence"/>
      :v.evidence?.partial||v.partial?<Problem {...props} message={t('检索结果可能不完整。','Results may be incomplete.')} name="evidence"/>:null}
    {warnings.length>0&&<details className="dt-gaps">
      <summary>{t('查看未覆盖的内容','View search limitations')}</summary>
      {warnings.map((warning,i)=><small key={i}>{warning}</small>)}
    </details>}
    {progress?<div className="dt-wait">{t('正在查找材料和进展…','Finding sources and updates…')}</div>:
      ['history','progress'].map(kind=>{
        const group=list.filter(i=>i.kind===kind)
        return <section key={kind} className="dt-source-group">
          <h3>{kind==='history'?t('历史材料','Past materials'):t('最新进展','Latest updates')}</h3>
          {!group.length&&<small>{t('未找到可用内容。','No usable matches found.')}</small>}
          {group.map(item=><div className="dt-source" data-ding="evidence" data-key={item.key} data-excluded={!!off(item)} key={item.key}>
            <details><summary><bdi>{item.name}</bdi></summary><p dir="auto">{item.text||t('暂无可用摘录。','No excerpt available.')}</p></details>
            <div className="dt-grouphead"><time>{item.date}</time>
              {item.excluded?<small>{t('未纳入','Excluded')}</small>:onToggle&&<button type="button" className="pm-link" data-ding="toggle"
                disabled={v.busy==='draft'||v.busy==='open'} aria-label={(off(item)?t('恢复 ','Include '):t('排除 ','Exclude '))+item.name}
                onClick={()=>onToggle(item.key)}>{off(item)?t('恢复','Include'):t('排除','Exclude')}</button>}</div>
          </div>)}
        </section>
      })}
    {!progress&&!v.materialError&&!v.evidence?.partial&&!v.partial&&onRetry&&<button type="button" disabled={!!v.busy} data-ding="retry" data-for="evidence" className="pm-link"
      onClick={()=>onRetry('evidence')}><Icon name="refresh" size={14}/>{t('重新查找材料','Refresh sources')}</button>}
  </aside>
}

function Instruction({v,t,onChange}) {
  const placeholder = {
    word:t('写明章节或原句，以及要修改的内容','Name the section or original text and the changes to make'),
    ppt:t('写明页码、标题和要修改的内容','Name the slides or titles and the changes to make'),
    excel:t('写明工作表、行列和要更新的内容','Name the worksheet, rows, columns and changes'),
    online:t('写明要修改的段落、页签或行，以及修改内容','Describe the paragraph, tab or row and what to change'),
  }[v.kind]
  return <label className="dt-instruction">
    <span>{t('修改要求','Instructions')}</span>
    <textarea data-ding="instruction" maxLength={2000} rows={3} value={v.instruction||''} disabled={v.busy==='draft'}
      onChange={e=>onChange({instruction:e.target.value})} placeholder={placeholder}/>
  </label>
}

function Target({v,t,onOnlineTab,onSheet,onForm}){
  const online=v.kind==='online'
  const tabs=online?v.online?.tabs||[]:v.sheets||[]
  const [manual,setManual]=React.useState(false)
  const variants=!online&&(!v.form&&v.forms?.length>0||v.forms?.length>1)?<select data-ding="form" disabled={!!v.busy}
    aria-label={t('选择通知附件','Select attachment')} value={v.formKey||''} onChange={e=>onForm(e.target.value)}>
    <option value="" disabled>{t('核对并选择原件','Verify and choose an attachment')}</option>
    {v.forms.map((f,i)=><option key={f.key} value={f.key}>{i+1}. {[f.name,f.date,f.size!=null?f.size+' B':''].filter(Boolean).join(' · ')}</option>)}
  </select>:null
  if(!tabs.length||tabs.length===1&&!v.askTab&&!(online&&!v.online.available&&v.online.tab==null))return variants
  const selected=online?v.tab:v.sheet
  const label=online?t('在线文档页签','Online document tab'):t('工作表','Worksheet')
  if(!manual&&!v.askTab&&(selected==null||selected===''))return <>{variants}<div className="dt-tab-hint">
    <small>{t('根据要求定位页签','Locate the tab from your instructions')}</small>
    <button type="button" data-ding="pick-tab" className="pm-link" disabled={!!v.busy}
      onClick={()=>setManual(true)}>{t('手动选择','Choose manually')}</button></div></>
  return <>{variants}<label className="dt-target">{label}
    <select data-ding={online?'online-tab':'sheet'} disabled={!!v.busy} value={selected??''} aria-label={label}
      onChange={e=>online?onOnlineTab(e.target.value===''?undefined:Number(e.target.value)):onSheet(e.target.value)}>
      <option value="">{t('根据修改要求定位','Locate from instructions')}</option>
      {tabs.map((s,i)=>{const name=typeof s==='string'?s:s.name
        return <option value={online?i:name} key={i}>{name}</option>})}
    </select>
  </label></>
}

function Actions({t,v,onEdit,onRetry}) {
  const online=v.kind==='online'
  const working=v.busy==='draft'
  const status=working?(online?t('正在核对修改…','Reviewing changes…'):t('正在生成副本…','Creating a copy…')):
    v.busy==='open'?t('正在打开原件，可先写修改要求。','Opening the file. You can type now.'):
    v.loadingSource?t('正在读取原件，可先写修改要求。','Reading the original. You can type now.'):
    v.editBlocker||(online?t('先核对修改内容，确认后才写入。','Review first. No changes are written without confirmation.'):
      t('另存完整副本，保留原件。','Save a complete copy. The original stays unchanged.'))
  return <footer className="dt-actions">
    <div className="dt-status" data-clarify={!!v.tabProblem} id="dt-reason" role="status" data-ding="reason">
      <span>{status}</span>
      {!v.busy&&(v.sourceError||!v.canOpen&&!v.asOf||online&&v.online&&!v.online.available&&!v.online.tabs?.length)&&
        <button type="button" className="pm-link" data-ding="retry" data-for="source" onClick={()=>onRetry('source')}>
          <Icon name="refresh" size={14}/>{t('重试','Retry')}</button>}
    </div>
    <div className="dt-buttons">
      <button type="button" data-ding="edit" className="pm-primary" aria-describedby="dt-reason" disabled={!!v.busy||!!v.editBlocker} onClick={()=>onEdit()}>
        {working?t('处理中…','Working…'):online?t('查看修改','Review changes'):t('修改并另存','Edit and save a copy')}<Icon name="right"/></button>
    </div>
  </footer>
}

function Editor(props){
  const {t,v,onOpen,onOriginal}=props
  const online=v.kind==='online'
  const readOnly=v.task.onlineProvider==='tencent'||!['word','ppt','excel','online'].includes(v.kind)
  const ref=React.useRef(null)
  React.useLayoutEffect(()=>{
    const node=ref.current
    if(!node)return
    const anchor=node.querySelector('[data-ding=review]')||node
    if(!v.result&&!v.tabProblem)node.querySelector('textarea')?.focus({preventScroll:true})
    anchor.scrollIntoView?.({block:v.result?'start':'nearest'})
  },[v.task.id,!!v.result,!!v.tabProblem])
  return <div ref={ref} className="dt-composer" data-ding="original" data-kind={v.kind}>
    {v.openError&&<div className="dt-problem" role="alert">{v.openError}</div>}
    {readOnly?<p className="dt-limit">{online?t('腾讯文档仅支持打开原件，请在浏览器中修改。','Edit this Tencent document in the browser.'):
      t('此格式暂不支持修改，请在钉钉中核对原件。','This format cannot be edited here. Check the original in DingTalk.')}</p>:<>
      {v.copy&&!v.result&&<div className="dt-copy">
        <div><small>{t('继续修改副本','Editing the latest copy')}</small><bdi>{v.copy.name}</bdi></div>
        <button type="button" className="pm-link" disabled={locked(v)} data-ding="use-original" onClick={()=>onOriginal()}>
          {t('改用原件','Use original')}</button>
        <button type="button" className="pm-link" disabled={locked(v)} data-ding="open-copy" onClick={()=>onOpen(true)}>
          {t('打开副本','Open copy')}<Icon name="open" size={15}/></button>
      </div>}
      <Instruction {...props}/>
      {v.result?<DingResult {...props} value={v}/>:<>
        {!v.tabProblem&&!v.online?.available&&/业务编号/u.test(v.online?.reason||'')&&<small>{v.online.reason}</small>}
        <Target {...props}/>
        {v.error&&<div className="dt-problem" role="alert">{v.error}</div>}
        <Actions {...props}/>
        {v.task.id&&!v.task.documentOnly&&<details className="dt-disclosure">
          <summary data-ding="sources">{t('任务依据','Task sources')}
            <span>{v.asOf?t('截至 ','Through ')+v.asOf:v.loadingEvidence?t('查找中…','Searching…'):
              v.materialError?t('部分材料未读取','Some sources not read'):
              v.evidence?.items?.length?t(v.evidence.items.length+' 条',v.evidence.items.length+' items'):''}</span>
          </summary>
          <Sources {...props}/>
        </details>}
      </>}
    </>}
  </div>
}

function FileRow({item,index,...props}){
  const {v,t,onChoose,onView}=props
  const active=v.task?.id===item.id
  const unsupported=!['word','ppt','excel','online'].includes(item.kind)
  const tencent=item.onlineProvider==='tencent'
  const opening=v.openingId===item.id
  const feedback=v.openedId===item.id
  const disabled=unsupported||opening||v.busy==='draft'
  const visited=item.activity==='visited'
  const sender=item.sender||(!item.documentOnly&&!visited?t('发送人未核实','Sender not verified'):'')
  const file=item.kind==='online'?{name:'online.'+({able:'ai',axls:'xls',adoc:'doc'}[item.onlineType]||'web')}:{name:titleOf(item)}
  const title=titleOf(item)
  return <article data-ding="result" data-index={index} data-kind={item.kind} className="dt-result" data-current={active}>
    <div className="dt-file">
      {v.recent&&<time className="dt-time" dateTime={item.time.replace(' ','T')}>{item.time.slice(11,16)}</time>}
      <FileIcon file={file}/>
      <div className="dt-file-info">
        <button type="button" data-ding="filename" className="dt-name" disabled={disabled}
          aria-label={t('打开原件 ','Open original ')+title} onClick={()=>onView(item)}>
          <bdi>{title}</bdi>
        </button>
        <div className="dt-meta">
          <span className="dt-type">{typeName(item,t)}</span>
          {visited?<span data-ding="activity">{t('我访问过','Visited by me')}</span>:
            sender&&<span data-ding="activity">{item.activity==='shared'&&t('','Shared by ')}<bdi data-ding="sender">{sender}</bdi>{item.activity==='shared'&&t(' 分享','')}</span>}
          {!v.recent&&item.time&&<time>{item.documentOnly&&t('创建于 ','Created ')}{item.time}</time>}
          {item.source&&<bdi>{item.source}</bdi>}
          {item.sourceCount>1&&<span className="dt-multiple" data-ding="source-count">
            {t('来自 '+item.sourceCount+' 个会话',item.sourceCount+' chats')}</span>}
        </div>
        {unsupported&&<small className="dt-candidate">{item.reason||t('此格式暂不支持修改，请在钉钉中核对原件。','Check this unsupported format in DingTalk.')}</small>}
        {tencent&&<small className="dt-candidate">{t('腾讯文档仅支持打开原件，请在浏览器中修改。','Open this Tencent document in the browser to edit it.')}</small>}
        {item.candidate&&<small className="dt-candidate">{t('候选文件，请核对原件','Possible match. Verify the file.')}{item.reason?' · '+item.reason:''}</small>}
      </div>
      <div className="dt-open">
        <button type="button" data-ding="open" className="pm-outline" disabled={disabled} onClick={()=>onView(item)}>
          {opening?t('打开中…','Opening…'):t('打开原件','Open original')}<Icon name="open" size={15}/></button>
        {!unsupported&&!tencent&&<button type="button" data-ding="choose" className="pm-outline dt-choose"
          aria-expanded={active} disabled={locked(v)} onClick={()=>onChoose(item)}>
          {!active&&<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinejoin="round" aria-hidden="true"><path d="M4 16 16 4a3 3 0 0 1 4 4L8 20l-5 1zM14 6l4 4"/></svg>}
          {active?t('收起','Collapse'):t('编辑','Edit')}</button>}
      </div>
    </div>
    {feedback&&(v.openingError?<div className="dt-problem" data-ding="open-error" role="alert">{v.openingError}</div>:
      <small className="dt-open-status" role="status">{t('已请求系统打开原件','Sent the original to the default app')}</small>)}
    {active&&<Editor {...props}/>}
  </article>
}

function dayLabel(day,t){
  const now=new Date()
  const local=date=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-')
  if(day===local(now))return t('今天','Today')
  now.setDate(now.getDate()-1)
  if(day===local(now))return t('昨天','Yesterday')
  const [year,month,date]=day.split('-')
  return t((String(new Date().getFullYear())===year?'':year+' 年 ')+Number(month)+'月'+Number(date)+'日',day)
}

function Recent({rows,...props}){
  const {v,t,onChange,onRecent}=props
  const groups=new Map()
  rows.forEach((item,index)=>{
    const day=item.time.slice(0,10)
    if(!groups.has(day))groups.set(day,[])
    groups.get(day).push({item,index})
  })
  return <section className="dt-results" data-ding="recent">
    <div className="dt-recent-head">
      <h2>{t('近期文件','Recent files')} <small>{t('近 7 天','Last 7 days')}</small></h2>
      <button className="pm-link" type="button" data-ding="toggle-recent" aria-expanded={!v.hideRecent} disabled={locked(v)}
        onClick={()=>onChange({hideRecent:!v.hideRecent})}><Icon name="eye" size={15}/>
        {v.hideRecent?t('显示近期文件','Show recent files'):t('隐藏近期文件','Hide recent files')}</button>
    </div>
    {!v.hideRecent&&<>
      {v.loadingRecent&&<div role="status" className="dt-wait">{t('正在查找近期文件…','Loading recent files…')}</div>}
      {!v.loadingRecent&&(v.recentError||v.partial||!!v.hints?.length)&&<div className="dt-limit dt-hints" role="status" data-ding="hints">
        {v.recentError?<p>{v.recentError}</p>:v.hints?.length?<Hints v={v} t={t}/>:
          t('部分近期文件未能加载，可用上方搜索框查找。','Some recent files are unavailable. Use search above.')}
        {!v.task&&(v.recentError||v.partial)&&<button className="pm-link" type="button" data-ding="refresh-recent" onClick={onRecent}>
          <Icon name="refresh" size={14}/>{t('重试','Retry')}</button>}
      </div>}
      {!v.loadingRecent&&!rows.length&&!v.recentError&&!v.hints?.length&&!v.partial&&
        <div className="dt-empty" role="status">{t('近 7 天未找到可定位的文件，可直接搜索文件名或发送人。','No recent files in the last 7 days. Search by name or sender.')}</div>}
      {[...groups].map(([day,files])=><section key={day} className="dt-day">
        <h3 data-ding="day">{dayLabel(day,t)}</h3>
        <div className="dt-list">{files.map(({item,index})=><FileRow {...props} key={item.id} item={item} index={index}/>)}</div>
      </section>)}
    </>}
  </section>
}

export function DingTask({english,value:v,...rest}) {
  const t=(zh,en)=>english?en:zh
  const props={...rest,t,v,english}
  const rows=v.tasks??(v.task?[{...v.task,kind:v.kind}]:[])
  return <div className="pm-dt" data-ding="root">
    <style>{styles}</style>
    <nav className="dt-nav"><button type="button" data-ding="home" disabled={locked(v)} onClick={()=>rest.onHome()}>
      ← {t('项目首页','Project home')}</button></nav>
    <section className="dt-finder">
      <Search {...props}/>
      {v.recent?<Recent {...props} rows={rows}/>:!!rows.length&&<section className="dt-results">
        <h2>{v.searched&&v.query!==v.searched&&<bdi>“{v.searched}” · </bdi>}{t('找到 '+rows.length+' 份文件',rows.length===1?'1 file found':rows.length+' files found')}</h2>
        <div className="dt-list">{rows.map((item,index)=><FileRow {...props} key={item.id} item={item} index={index}/>)}</div>
      </section>}
    </section>
  </div>
}
