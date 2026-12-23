import * as React from 'react'
import styles from './ding-return.css'

const text=value=>typeof value==='string'&&!!value.trim()&&!/[\p{Cc}\p{Cf}]/u.test(value)
const id=value=>text(value)&&/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)
const outcomes=['sent','failed','unknown','checking','blocked']
const chatType=(source,t)=>source.type==='group'?t('群聊','Group chat'):t('单聊','Direct chat')
// A cached edit retains its changes array across collapse / expand. Keep only
// the outcome with that edit, never a dialog ticket, source selection or text.
const attempts=new WeakMap()

// A receipt belongs to a single completed edit. Never infer the destination from
// a search hit, or substitute the previous successful copy for this result.
export function DingReturn(props){
  const {receipt,call,fileName,changes,unresolved,online}=props
  if(!id(receipt)||!text(fileName)||typeof call!=='function'||!Array.isArray(changes)||
    !changes.length||changes.some(row=>row?.status!=='done')||unresolved?.length)return null
  return <ReturnAction key={JSON.stringify([receipt,fileName,online])} {...props}/>
}

function validTicket(ticket,fileName,online){
  if(!id(ticket?.token)||ticket.fileName!==fileName||ticket.kind!==(online?'online':'local')||
    !text(ticket.version)||!text(ticket.account)||!Number.isSafeInteger(ticket.expiresAt)||
    !Array.isArray(ticket.sources)||!ticket.sources.length)return false
  if(online&&(!text(ticket.link)||!/^https:\/\/(?:alidocs|docs)\.dingtalk\.com\/[\w/-]+$/i.test(ticket.link)))return false
  const ids=new Set(),labels=new Set()
  return ticket.sources.every(s=>{
    if(!id(s?.id)||!['group','private'].includes(s.type)||!text(s.name)||!text(s.source))return false
    const label=s.type+' '+s.name.normalize('NFKC').replace(/\s+/gu,'').toLowerCase()
    if(ids.has(s.id)||labels.has(label))return false
    ids.add(s.id)
    labels.add(label)
    return true
  })
}

function ReturnAction({receipt,call,fileName,online,busy,changes,t}){
  const [view,set]=React.useState(()=>{
    const saved=attempts.get(changes)
    return {status:saved?.receipt===receipt?saved.status:'idle'}
  })
  const request=React.useRef(null)
  const active=React.useRef(null)
  const {status,ticket,message}=view
  const title=online?t('通知原会话','Notify original chat'):t('发回钉钉','Send back to DingTalk')
  const reviewing=status==='preview'||status==='ready'||status==='sending'
  const checking=status==='unknown'||status==='checking'||status==='query'
  const expired=t('核对单已过期，请重新核对。','This review expired. Review again.')
  const unavailable=t('未能核实发送身份、原会话或文件版本。请重新查找原件并核对。','Could not verify the account, chat or file version. Find and review the original again.')
  const unknown=t('发送结果不明，请到钉钉原会话核实。不会自动重发。','Delivery unknown. Check the original DingTalk chat. No automatic resend.')
  function invalidate(){
    active.current=null
    request.current?.abort()
    request.current=null
  }
  React.useLayoutEffect(()=>invalidate,[])
  function close(){
    if(status==='sending')return
    invalidate()
    set({status:'idle'})
  }
  async function run(action,input){
    const ctl=new AbortController()
    request.current=ctl
    const preview=action==='omniReturnPreview'
    const query=action==='omniReturnStatus'
    // If this component disappears during a send, require a status check on return.
    if(!preview&&!query)attempts.set(changes,{receipt,status:'unknown'})
    set(preview?{status:'preview'}:query?{status:'query'}:{status:'sending',ticket})
    try{
      const data=await call(action,input,ctl.signal)
      if(ctl.signal.aborted)return
      if(preview&&data?.status==null){
        if(!validTicket(data,fileName,online))return set({status:'blocked',message:unavailable})
        if(data.expiresAt<=Date.now())return set({status:'blocked',message:expired})
        active.current=data
        return set({status:'ready',ticket:data})
      }
      // A status lookup must never turn an uncertain send into a new offer.
      if(!outcomes.includes(data?.status)||(query&&data.status==='blocked'))throw new Error('UNKNOWN')
      if(data.status==='blocked')attempts.delete(changes)
      else attempts.set(changes,{receipt,status:data.status})
      set({status:data.status,message:text(data.message)?data.message:''})
    }catch{
      if(!ctl.signal.aborted)set(preview?{status:'blocked',message:unavailable}:{status:'unknown'})
    }finally{
      if(request.current===ctl)request.current=null
    }
  }
  function confirm(source){
    if(busy||request.current||status!=='ready'||!ticket||active.current!==ticket||!ticket.sources.includes(source))return
    // Consume synchronously before the first await, including on a lost reply.
    active.current=null
    if(Date.now()>=ticket.expiresAt)return set({status:'blocked',message:expired})
    void run('omniReturnConfirm',{token:ticket.token,sourceId:source.id,confirmed:true})
  }
  const note=status==='sent'?message||t('已发回钉钉。','Sent to DingTalk.'):
    status==='failed'?message||t('发送失败，请前往钉钉核对。','Delivery failed. Check DingTalk.'):
    status==='blocked'?message||unavailable:
    status==='query'?t('正在查询发送状态…','Checking delivery…'):
    checking?unknown:''
  return <>
    <style>{styles}</style>
    {(status==='idle'||status==='blocked'||reviewing)&&<button type="button" className="pm-primary dt-return-trigger"
      data-ding="return-preview" aria-haspopup="dialog" disabled={busy||reviewing}
      onClick={()=>{if(!busy&&!request.current&&!reviewing)void run('omniReturnPreview',{receipt})}}>{title}</button>}
    {checking&&<button type="button" className="pm-outline" data-ding="return-status" disabled={busy||status==='query'}
      onClick={()=>{if(!busy&&!request.current)void run('omniReturnStatus',{receipt})}}>{t('查询发送状态','Check delivery')}</button>}
    {note&&<div data-ding="return-result" className="dt-return-note" data-status={status} role={status==='sent'?'status':'alert'}>{note}</div>}
    {reviewing&&<ReturnDialog {...{t,title,online,ticket,close,confirm,busy}} count={changes.length} sending={status==='sending'}/>}
  </>
}

function ReturnDialog({t,title,online,ticket,close,confirm,busy,count,sending}){
  const dialog=React.useRef(null)
  const cancel=React.useRef(null)
  const label=React.useId()
  const [choice,select]=React.useState(null)
  const [expired,expire]=React.useState(false)
  React.useLayoutEffect(()=>{
    const node=dialog.current
    node.showModal()
    cancel.current.focus({preventScroll:true})
    return ()=>node.close()
  },[])
  React.useEffect(()=>{
    if(!ticket||sending)return
    const timer=setTimeout(()=>expire(true),Math.max(0,ticket.expiresAt-Date.now()))
    return ()=>clearTimeout(timer)
  },[ticket,sending])
  const multi=ticket?.sources.length>1
  const source=multi?choice:ticket?.sources[0]
  const notice=sending?t('正在核实发送结果，请勿重复操作。','Checking delivery. Please wait.'):
    expired?t('核对单已过期，请取消后重新核对。','Review expired. Cancel and open a new review.'):
    !source?t('请先选择一个原会话。','Choose one original chat.'):
    (source.type==='group'?t('群内所有成员可见。','Visible to all group members. '):t('仅发给原单聊联系人。','Only the original contact will receive this. '))+
    (online?t('只发送原链接，不改变访问权限。','Only the original link is sent. Access is unchanged.'):
      t('以新文件消息发出，原件不变。','Sends a new file message. The original stays unchanged.'))
  return <dialog className="dt-return-dialog" data-ding="return-dialog" ref={dialog} aria-labelledby={label}
    aria-busy={sending||!ticket} onCancel={e=>{e.preventDefault();close()}}
    onKeyDownCapture={e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation()}}}>
    <h2 id={label}>{title}</h2>
    <div className="dt-return-body">
      {!ticket?<p role="status">{t('正在核对原会话与文件…','Checking the original chat and file…')}</p>:<>
        {multi&&<fieldset disabled={sending||expired}>
          <legend>{t('这份文件来自多个会话，请选一个','Choose one of the original chats')}</legend>
          {ticket.sources.map((s,index)=><label key={s.id} data-selected={s===source}>
            <input type="radio" data-ding="return-source" name={label} value={index} checked={s===source} onChange={()=>select(s)}/>
            <span>{chatType(s,t)} · <bdi>{s.name}</bdi><small dir="auto">{s.source}</small></span>
          </label>)}
        </fieldset>}
        <dl>
          <dt>{t('发送身份','Sender')}</dt><dd dir="auto">{ticket.account}</dd>
          <dt>{t('原会话','Original chat')}</dt><dd><strong>{source?<>{chatType(source,t)} · <bdi>{source.name}</bdi></>:t('尚未选择','Not selected')}</strong></dd>
          {source&&<><dt>{t('原消息','Shared by')}</dt><dd dir="auto">{source.source}</dd></>}
          <dt>{online?t('在线文档','Document'):t('发送副本','Edited copy')}</dt><dd dir="auto"><strong>{ticket.fileName}</strong></dd>
          {online&&<><dt>{t('原链接','Original link')}</dt><dd dir="ltr">{ticket.link}</dd></>}
          <dt>{t('文件版本','Version')}</dt><dd dir="auto">{ticket.version}</dd>
          <dt>{t('修改结果','Edits')}</dt><dd>{online?t('已回读核实 '+count+' 处',count+' edits verified'):t('已修改 '+count+' 处',count+' edits saved')}</dd>
        </dl>
        <p id={label+'-notice'} role="status" className="dt-return-warning">{notice}</p>
      </>}
    </div>
    <div className="dt-return-actions">
      <button type="button" data-ding="return-cancel" className="pm-outline" ref={cancel} disabled={sending} onClick={close}>{t('取消','Cancel')}</button>
      {ticket&&<button type="button" data-ding="return-confirm" className="pm-primary" aria-describedby={label+'-notice'}
        disabled={!source||sending||busy||expired} onClick={e=>{
          if(e.nativeEvent.isTrusted&&e.detail<=1&&!expired)confirm(source)
        }}>
        {sending?t('发送中…','Sending…'):online?t('确认通知','Confirm notification'):t('确认发送','Confirm send')}
      </button>}
    </div>
  </dialog>
}
