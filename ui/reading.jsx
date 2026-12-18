import * as React from 'react'
import { Modal } from './common.jsx'
import { readingGroups, tableHighlight } from './reading.js'
import { errorKey } from './locales.js'
import { weeklyDocumentText } from './workflows.js'
import css from './reading.css'

function Highlights({group,t}) {
  const summary=tableHighlight(group)
  if(!summary?.rows.length)return null
  if(summary.kind==='usage')return <div className="pm-points">
    <strong>{summary.rule}</strong>
    {summary.rows.map(row=><div key={row.num}><span>{row.label}</span>
      <strong>{row.value || '—'}{row.value && /^\d+([.]\d+)?$/.test(row.value)?' '+t('points'):''}</strong></div>)}
  </div>
  return <div className="pm-plans">{summary.rows.map(row=>
    <div key={row.num}><strong>{row.id}</strong><span>{row.start||'—'} → {row.end||'—'}</span>
      <b>{row.status||'—'}</b><span>{t('depends')} · {row.depends||'—'}</span>
      <details><summary>{t('planDetail')}</summary>{row.item}</details>
    </div>)}</div>
}
function ReadingBody({group,t}) {
  return <>
    <Highlights group={group} t={t}/>
    {group.rows.length>0&&<details open={!tableHighlight(group)}><summary>{t('cellText')}</summary>
      {group.rows.map(({num,values})=><div key={num} className="pm-record">
        {Object.entries(values).map(([col,v])=><div key={col}><b>{col}{num}</b><span>{v}</span></div>)}
      </div>)}
    </details>}
    {group.lines.map((line,i)=><p key={i}>{line}</p>)}
    {group.notes.length>0&&<details><summary>{t('slideNotes')}</summary>{group.notes.map((line,i)=><p key={i}>{line}</p>)}</details>}
  </>
}
export function Reading({workspace,file,service,t,close}) {
  const [state,setState]=React.useState({})
  const [message,notify]=React.useState('')
  const [zoom,scale]=React.useState(100)
  const [index,select]=React.useState(0)
  const [reload,retry]=React.useReducer(n=>n+1,0)
  const body=React.useRef(null)
  React.useEffect(()=>{
    const controller=new AbortController()
    setState({})
    service.reading(workspace,file,controller.signal).then(({lines,truncated,wordBodyOnly})=>{
      if(controller.signal.aborted)return
      const groups=readingGroups(lines)
      const preferred=/^(?:版本规划说明|竞品研究结论)$/u.test(groups[0]?.name)?0:groups.findIndex(g=>tableHighlight(g))
      select(Math.max(0,preferred))
      const copyText=weeklyDocumentText({lines,truncated,wordBodyOnly})
      setState({groups,truncated,copyText,path:file.path,version:file.version,workspace:workspace.path})
    }).catch(error=>{if(!controller.signal.aborted)setState({error:errorKey(error,'READ_FAILED')})})
    return ()=>controller.abort()
  },[workspace.workspaceId,workspace.path,file.path,file.version,reload])
  async function invoke(fn){
    notify('')
    try {await fn(workspace,file)}catch(error){notify(errorKey(error,'READ_FAILED'))}
  }
  const group=state.groups?.[index]
  return <Modal title={file.name} close={close} closeLabel={t('close')}>
    <style>{css}</style>
    <section className="pm-reading">
      <div className="pm-row">
        <button className="pm-primary" type="button" onClick={()=>invoke(service.preview)}>{t('originalPreview')}</button>
        <button className="pm-outline" type="button" onClick={()=>invoke(service.download)}>{t('download')}</button>
        {state.copyText&&state.path===file.path&&state.version===file.version&&state.workspace===workspace.path&&
          <button className="pm-outline" type="button" onClick={async()=>{
            try{await navigator.clipboard.writeText(state.copyText);notify(t('copy.done'))}
            catch{notify(t('copy.failed'))}
          }}>{t('copy.body')}</button>}
        <span className="pm-row pm-zoom">
          <button type="button" aria-label={t('zoomOut')} disabled={zoom<=80} onClick={()=>scale(zoom-10)}>−</button>
          <button type="button" aria-label={t('zoomReset')} onClick={()=>scale(100)}>{zoom}%</button>
          <button type="button" aria-label={t('zoomIn')} disabled={zoom>=200} onClick={()=>scale(zoom+10)}>+</button>
        </span>
      </div>
      <p className="pm-muted">{t('readingScope')}</p>
      {message&&<p role="alert">{t(message)}</p>}
      {state.error?<p role="alert">{t(state.error)} <button className="pm-link" type="button" onClick={retry}>{t('retry')}</button></p>
        :!state.groups?<p role="status">{t('filesLoading')}</p>
        :!group?<p role="status">{t('summaryEmpty')}</p>:<>
          {state.truncated&&<p className="pm-warning">{t('readingLimit')}</p>}
          {state.groups.length>1&&<div className="pm-row pm-read-nav">{state.groups.map((g,i)=>
            <button key={i} type="button" aria-pressed={i===index} onClick={()=>{select(i);body.current.scrollTop=0}}>{g.name||t('mainText')}</button>)}</div>}
          <div ref={body} role="region" tabIndex={0} aria-label={group.name||t('mainText')} className="pm-read-text" style={{fontSize:zoom*0.15+'px'}}>
            <ReadingBody group={group} t={t}/>
          </div>
        </>}
    </section>
  </Modal>
}
