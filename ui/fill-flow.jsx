import * as React from 'react'
import { DingFlow } from './ding-flow.jsx'
import { FillSource } from './fill-source.jsx'
import { FillReview } from './fill-review.jsx'
import { projectName } from './workflows.js'
import { en } from './locales.js'

const errors = {
  BUSY: ['工作台正在处理其他材料，请稍后重试。', 'The workbench is busy. Try again shortly.'],
  NO_SESSION: ['无法打开项目，请重新选择项目。', 'Reopen this project to continue.'],
  ACCESS_DENIED: ['请用工作台所有者账号操作。', 'Use the owner account to continue.'],
  WORKSPACE_CHANGED: ['材料或项目已变更，请刷新后重新选择。', 'Refresh and reselect the project files.'],
  INVALID_FILE: ['无法读取所选文件，请选择项目目录里的普通文件。', 'Select regular files in the project folder.'],
  DISCOVERY: ['自动材料已失效或与通知不符，请重新查找。', 'Refresh the sources for this notice.'],
  REFERENCE: ['参考材料为空、过大或无法完整读取，请精简后重试。', 'A reference is empty, too large or incomplete. Shorten it and retry.'],
  MODEL_LIMIT: ['模型输出达到长度上限，请减少选中行数再生成。', 'The model hit its output limit. Select fewer rows and retry.'],
  MODEL_EMPTY: ['模型没有返回正文，请重试生成。', 'The model returned no text. Retry generation.'],
  MODEL_TIMEOUT: ['模型响应超时，请稍后重试生成。', 'The model timed out. Retry shortly.'],
  MODEL_AUTH: ['模型登录或授权失效，请检查 Harness 的模型账号后重试。', 'Check the model account and its permissions in Harness and retry.'],
  MODEL_QUOTA: ['模型额度不足，请检查 Harness 的模型额度。', 'Check the available model quota in Harness.'],
  MODEL: ['生成未完成。请检查 Harness 默认模型和网络后重试。', 'Check the Harness default model and network, then retry.'],
  RESULT: ['未能定位可填单元格。请写明表头、目标列和行号后重试。', 'Specify the header row, target columns and row numbers, then retry.'],
  TIMEOUT: ['处理超时，请缩小填报范围后重试。', 'Request timed out. Try a smaller range.'],
  EXPORT: ['无法导出，请检查核对内容和浏览器下载权限。', 'Check the reviewed content and browser download permissions.'],
}
function download(base64, name, pending, english) {
  const bytes = Uint8Array.from(atob(base64), x => x.charCodeAt(0))
  if (bytes[0] !== 80 || bytes[1] !== 75) throw new Error('EXPORT')
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name.replace(/\.xlsx$/i, '').replace(/[\\/:*?"<>|]/g, '_') + (english ? pending ? '-draft.xlsx' : '-reviewed.xlsx' : pending ? '-核对草稿.xlsx' : '-核对副本.xlsx')
  document.body.appendChild(link)
  try { link.click() } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000) }
}

// Selected excerpts and edits live only in this mounted workbench, scoped to project id + path.
export function useFillFlow({ t, service, start, workspace, data, reason, drafts, refresh, canList }) {
  const english = t('workspace.choose') === en['workspace.choose']
  const [page, setPage] = React.useState('')
  const [value, setValue] = React.useState(() => drafts?.get('fill-source') || {})
  const [review, setReview] = React.useState(() => drafts?.get('fill-review'))
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const operation = React.useRef()
  const taskState = React.useRef()
  const taskKey = workspace?.workspaceId+'|'+workspace?.path
  React.useEffect(()=>{taskState.current=undefined},[taskKey,reason])
  React.useEffect(() => () => operation.current?.abort(), [reason])
  function show(next) {
    setPage(next)
    setError('')
    requestAnimationFrame(() => document.querySelector('.product-pm-home')?.scrollTo?.(0,0))
  }
  const updateSource = next => {
    setError('')
    setValue(next)
    drafts?.set('fill-source', next)
  }
  const updateReview = next => {
    setReview(next)
    drafts?.set('fill-review', next)
  }
  const message = (err, fallback) => (errors[err?.message] || errors[fallback])[english ? 1 : 0]
  async function execute(action, fallback) {
    if (reason || operation.current) return
    const abort = operation.current = new AbortController()
    setBusy(true)
    setError('')
    try { await action(abort.signal) }
    catch (err) { if (!abort.signal.aborted) setError(message(err, fallback)) }
    finally { operation.current = null; setBusy(false) }
  }
  function enter(stage, previous = value) {
    if (!workspace || reason || busy) return
    updateSource({ ...previous, stage })
    show('source')
    if (!canList && service.beginFill) void execute(async signal => {
      await service.beginFill(workspace, signal)
      signal.throwIfAborted()
      refresh()
    }, 'NO_SESSION')
  }
  const call = (op, input, signal) => service.fill(op, { ...input, workspace }, signal)
  const onHome = () => { taskState.current=undefined;show('') }
  function onDing(){
    if(!workspace||reason||busy)return
    taskState.current=undefined
    show('omni')
    if(!canList&&service.beginFill)void execute(async signal=>{
      await service.beginFill(workspace,signal)
      signal.throwIfAborted()
      refresh()
    },'NO_SESSION')
  }
  function onGrid(v){
    taskState.current=v
    const {task,query,days,asOf,template,form,formVersion,sheet,forms,variantsRoot,instruction,table}=v
    updateSource({stage:'sources',fromOmni:true,task,query,days,asOf,template,form,formVersion,sheet,forms,variantsRoot,
      notificationId:task.id,notice:task.text,noticeTime:task.time,noticeSource:task.source,requirement:instruction,
      formRoot:formVersion.slice(5),job:{kind:'inspect'},omittedKeys:v.excluded||[],
      extraText:v.extraText||'',
      previous:{sheet,fingerprint:template?.fingerprint,rows:instruction?.trim()&&table?.scope==='matched'&&table?.targets?.length&&v.topics?.length===1?table.selectedRows:[],
        targets:table?.targets||[]}})
    show('source')
  }
  const onTasks=()=>{if(taskState.current)show('omni');else onDing()}
  const onResume = () => show('review')
  const onBack = () => enter('sources', review.source)
  const onStart = source => execute(async signal => {
    const { form, sheet, formVersion, refs, refVersions, requirement, notice, extraText } = source
    const { notificationId, discoveryId, autoKeys, asOf, selection, module } = source
    const result = await call('generate', { notificationId, discoveryId, autoKeys, asOf, module, selection, form, sheet, formVersion, refs, refVersions, requirement, notice, extraText, english }, signal)
    signal.throwIfAborted()
    if (!result?.rows?.length) throw new Error('RESULT')
    updateReview({ ...result, name: form, sheet, notice, sources: [...refs,...(source.autoItems || []).filter(x => autoKeys?.includes(x.key) && !x.excluded).map(x => x.date+" · "+x.name)], source })
    show('review')
  }, 'MODEL')
  const onSave = ({ name, sheet, headers, rows }) => execute(async signal => {
    const projection = rows.map(({id, group, title, body, done, reason}) => ({id, group, title, body, done, reason:reason || (done ? '' : 'pending'), ref:''}))
    const { base64 } = await call('export', { name, sheet, headers, rows:projection, english }, signal)
    signal.throwIfAborted()
    download(base64, name, rows.some(row => !row.done), english)
  }, 'EXPORT')
  const sameSource = review?.source && ['notificationId','notice','form','formVersion','sheet','asOf','discoveryId','requirement','extraText','refs','refVersions','autoKeys','rows','module']
    .every(k => JSON.stringify(review.source[k]) === JSON.stringify(value[k]))
  const reviewSummary = review && { name:review.name, version:review.source?.formVersion, count:review.rows.length, pending:review.rows.filter(row => !row.done).length,
    fromDing:!!review.source?.noticeSource, onView:onBack }
  let content = null
  if (!reason && workspace && page === 'omni') {
    content=busy?<p role="status">{english?'Connecting to the project…':'正在连接项目…'}</p>:<>
      {error&&<p className="pm-warning" role="alert">{error}</p>}
      <DingFlow key={taskKey} {...{english,workspace,start,call,onHome,onGrid,download,message}} initial={taskState.current} files={data.files}/>
    </>
  } else if (!reason && workspace && page === 'review' && review) {
    content = <>{error && <p role="alert" className="pm-warning">{error}</p>}
      <FillReview onCompare={(token,signal)=>call('compare',{token},signal)} {...{ review, t, english, onHome, onBack, onSave }} onChange={updateReview} onNotice={review.source?.fromOmni?onTasks:onDing} />
    </>
  } else if (!reason && workspace && page === 'source') {
    content = <FillSource {...{ value, onTasks, english, onHome, onStart, busy, error }} files={data.files} project={projectName(workspace)}
      onChange={updateSource} onRefresh={refresh} loading={data.loading} limited={data.limited} onReview={sameSource ? onResume : undefined}
      onSearch={(params,signal) => call('tasks', params,signal)}
      onDiscover={(params,signal) => call('discover',params,signal)}
      onInspect={(params,signal) => call('inspect',{ ...params,grid:true },signal)} />
  }
  return { content, actions:{ onFill:() => enter('sources',value.fromOmni?{}:value), onDing, onResume, reviewSummary } }
}
