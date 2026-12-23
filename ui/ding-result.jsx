import * as React from 'react'
import { Icon } from './common.jsx'
import { DingReturn } from './ding-return.jsx'

function Changes({v,t,onChange,onCompare}) {
  const result=v.result
  const labels={
    pending:t('待确认','Pending confirmation'),done:t('已修改','Changed'),
    conflict:t('冲突','Conflict'),failed:t('未修改','Failed'),unknown:t('结果不明','Unknown'),
  }
  const groups=Object.entries(labels).map(([key,label])=>({
    key,label,items:result.changes.filter(c=>(Object.hasOwn(labels,c.status)?c.status:'unknown')===key)
  })).filter(g=>g.items.length)
  const display=text=>text==null||text===''?<span className="pm-muted">{t('空白','Blank')}</span>:text
  return <section className="dt-changes dt-panel" data-ding="details">
    <div className="dt-grouphead">
      <h2>{t('修改明细','Change details')}</h2>
      {result.sheet&&<span>{result.sheet}</span>}
      {result.comparison&&result.compareColumns&&<button type="button" data-ding="compare" className="pm-link" disabled={!!v.busy}
        onClick={()=>v.submitted?onChange({submitted:null}):onCompare()}>
        {v.comparing?t('正在读取交稿…','Opening submission…'):v.submitted?t('收起对照','Hide comparison'):t('对照本人交稿','Compare my submission')}</button>}
      {result.model&&<span>{result.model}</span>}
    </div>
    <div className="dt-counts" role="status">
      {groups.map(g=><span key={g.key} data-status={g.key}>{g.label} {g.items.length}</span>)}
      {!!result.unresolved?.length&&<span>{t('待定位','Unresolved')} {result.unresolved.length}</span>}
    </div>
    {!!result.unresolved?.length&&<div className="dt-unresolved" data-ding="unresolved">
      <h3>{t('待定位','Unresolved')}</h3>
      <ul>{result.unresolved.map((reason,i)=><li key={i}>{reason}</li>)}</ul>
    </div>}
    {!groups.length&&!result.unresolved?.length&&<p>{t('暂无可执行的修改，请补充具体位置和内容。','Specify the location and content to change.')}</p>}
    {!!groups.length&&<div className="dt-review-row dt-review-head" aria-hidden="true">
      <span>{t('位置与状态','Location and status')}</span><span>{t('修改前','Before')}</span><span>{groups.length===1?(groups[0].key==='done'?t('修改后','After'):t('拟修改','Proposed')):t('修改后 / 拟修改','After / Proposed')}</span>
    </div>}
    {groups.map(({key,label,items})=>items.map((c,i)=>{
      const after=key==='done'?t('修改后','After'):t('拟修改','Proposed')
      return <div key={key+i} data-ding="change" data-status={key} className="dt-review-row">
        <div><strong dir="auto">{c.location||c.address}</strong><small>{label}</small></div>
        <div className="dt-value"><small>{t('修改前','Before')}</small><bdi>{display(c.before)}</bdi>
          {v.submitted&&c.address&&Object.hasOwn(v.submitted,c.address)&&<div className="dt-compared"><b>{t('本人交稿','My submission')}</b>
            <div>{display(v.submitted[c.address])}</div></div>}</div>
        <div className="dt-value"><small>{after}</small><bdi>{display(c.after)}</bdi></div>
        {(c.reason||c.ref)&&<div className="dt-note">
          {c.reason&&<p>{c.reason}</p>}
          {c.ref&&<small>{t('依据','Source')} · {c.ref}</small>}
        </div>}
      </div>
    }))}
  </section>
}

export function DingResult({t,value:v,onChange,onReturn,onConfirm,onCompare,onOpen,call,english}) {
  const r=v.result
  const busy=!!v.busy
  const online=v.kind==='online'
  const pending=online&&r.changes.filter(c=>c.status==='pending').length
  const ready=!!(pending&&r.token)
  const done=r.changes.some(c=>c.status==='done')
  const unknown=r.changes.some(c=>c.status==='unknown')
  const canReturn=!!r.receipt&&!r.unresolved?.length&&done&&r.changes.every(c=>c.status==='done')&&
    (online?!v.task.documentOnly&&!v.confirming:!!r.copyToken)
  const title=v.confirming?t('正在写入在线文档…','Writing changes…'):
    ready?t('核对在线修改','Review online changes'):
    online?t('在线修改结果','Online edit results'):
    r.copyToken?t('已另存副本','Edited copy saved'):t('修改结果','Edit results')
  const tab=v.online?.tabs?.[r.tab??v.tab??v.autoTab]
  const tabName=typeof tab==='string'?tab:tab?.name
  const status=v.comparing?t('正在对照本人交稿…','Comparing your submission…'):
    v.confirming?t('正在写入，请勿重复操作。','Writing changes. Please wait.'):
    ready?t('尚未写入。确认后仅将 '+pending+' 项写入'+(tabName?'“'+tabName+'”页签':'原件')+'。',
      'Nothing written yet. Confirm to apply '+pending+' changes to '+(tabName?'“'+tabName+'”':'the original')+'.'):
    online?(unknown?t('请打开原件核实结果，避免重复写入。','Check the original before editing again.'):
      done?t('可打开原件核实已写入的内容。','Open the original to check saved edits.'):t('没有确认写入的修改，请核对原件。','No edits confirmed. Check the original.')):
    r.copyToken?t('原件已保留，可在最新副本上继续修改。','Continue from this copy. The original is unchanged.'):
    t('未生成新副本，请补充修改要求。','No new copy was created. Adjust your request.')
  return <section data-ding="review">
    <header className="dt-head">
      <h2>{title}</h2>
      <p className="pm-muted" dir="auto">{[r.name,online&&tabName].filter(Boolean).join(' · ')}</p>
      {r.message&&<p className="dt-message" role="status">{r.message}</p>}
    </header>
    <Changes {...{v,t,onChange,onCompare}}/>
    <footer className="dt-actions">
      <div className="dt-status" id="dt-result-hint">
        {v.error&&<div role="alert" className="dt-problem">{v.error}</div>}
        <span role="status">{status}</span>
        {v.openStatus&&<small role="status">{v.openStatus}</small>}
      </div>
      <div className="dt-buttons">
        {!v.confirming&&<button type="button" className={r.copyToken||ready?'pm-outline':'pm-primary'} data-ding={ready?'return':'continue'} disabled={busy}
          onClick={()=>onReturn()}>{r.copyToken?t('继续修改副本','Continue editing'):t('调整要求','Adjust request')}</button>}
        {ready&&<button type="button" className="pm-primary" data-ding="confirm" aria-describedby="dt-result-hint"
          disabled={busy} onClick={()=>onConfirm()}>{t('确认写入','Confirm changes')}</button>}
        {r.copyToken&&<button type="button" className="pm-primary" data-ding="open-copy" disabled={busy}
          onClick={()=>onOpen(true)}>{t('打开副本','Open copy')}<Icon name="open"/></button>}
        {canReturn&&<DingReturn key={v.task.id} receipt={r.receipt} call={call} t={t} english={english} online={online}
          busy={busy} changes={r.changes} unresolved={r.unresolved} fileName={r.name}/>}
      </div>
    </footer>
  </section>
}
