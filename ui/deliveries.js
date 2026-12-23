/** RC5 workspace files are addressed through a current, matching Session, never a local absolute path. */
import { waitFor } from './workflows.js'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
const valid = name => typeof name==='string' && !/[\\/:\p{Cc}]/u.test(name) && !/^~\$/u.test(name) && /\.(?:docx|pptx|xlsx|pdf)$/iu.test(name)
const fail = reason => { throw new Error(reason) }
const unpack = result => result?.ok ? result.value : fail('READ_FAILED')
const deadline = (signal,ms=15000) => signal ? AbortSignal.any([signal,AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms)
async function receiptKey(name,version) {
  const bytes=new TextEncoder().encode(JSON.stringify(version===undefined?[name]:[name,version]))
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')
}
export function createDeliveries(ctx) {
  const sessions=()=>ctx.sessions.list.getSnapshot().byId
  let recovery
  // The recovery baseline is only authoritative until the live store advances.
  function snapshotForFiles() {
    const host=ctx.workspaces.list.getSnapshot()
    if(recovery?.base===host && recovery.items===host.items && recovery.archived===host.archivedSessionIds)return recovery.value
    recovery=undefined
    return host
  }
  function scope(workspace, explicit) {
    const snapshot=snapshotForFiles()
    const current=snapshot.items.find(row=>row.workspaceId===workspace.workspaceId)
    if(!current || !workspace.path || workspace.path!==current.path) fail('WORKSPACE_CHANGED')
    const byId=sessions()
    const ids=current.sessionIds.filter(id=>byId[id]?.cwd===current.path && !snapshot.archivedSessionIds?.includes(id))
    if(explicit && !ids.includes(explicit)) fail('WORKSPACE_CHANGED')
    return {ids,id:explicit??ids[0]}
  }
  function bound(workspace,file) {
    if(!valid(file.name)||file.path!==file.name || file.workspaceId!==workspace.workspaceId || file.workspacePath!==workspace.path)fail('INVALID_FILE')
    return scope(workspace,file.sessionId).id || fail('NO_SESSION')
  }
  async function call(workspace,id,action,path,signal,version){
    if(!id)fail('NO_SESSION')
    scope(workspace,id)
    const api=ctx.remote.productPmKnowledge
    if(!api?.deliveryAction)fail('UNAVAILABLE')
    const send=async()=>{
      signal.throwIfAborted()
      const result=await waitFor(signal,api.deliveryAction(id,JSON.stringify({base:workspace.path,action,path,version})))
      signal.throwIfAborted()
      scope(workspace,id)
      if(!result?.ok)fail('ACCESS_DENIED')
      const info=JSON.parse(result.value)
      if(info.error)fail(info.error)
      return info
    }
    return waitFor(signal,ctx.sessions.using ? ctx.sessions.using(id,{source:'controllerOperation',signal},send) : send())
  }
  const listing=async(workspace,id,signal)=>{
    if(!ctx.remote.workspaceFiles?.list)fail('UNAVAILABLE')
    const data=unpack(await waitFor(signal,ctx.remote.workspaceFiles.list(id,'.',signal)))
    signal.throwIfAborted()
    scope(workspace,id)
    if(data.path!=='' && data.path!=='.')fail('WORKSPACE_CHANGED')
    return data
  }
  async function verify(workspace,file,signal) {
    const id=bound(workspace,file)
    signal.throwIfAborted()
    if(typeof file.version!=='string'||!file.version.trim()||!ctx.remote.workspaceFiles?.stat)fail('VERSION_UNKNOWN')
    const current=unpack(await waitFor(signal,ctx.remote.workspaceFiles.stat(id,file.name,signal)))
    signal.throwIfAborted()
    if(!current?.version)fail('VERSION_UNKNOWN')
    if(current.version!==file.version)fail('WORKSPACE_CHANGED')
    bound(workspace,file)
    return {...current,id}
  }
  return {
    recover(base,value) {
      recovery=value?.recovered && base===ctx.workspaces.list.getSnapshot() ? {base,value,items:base.items,archived:base.archivedSessionIds} : undefined
    },
    verify:async(workspace,file,signal)=>{
      try { return await verify(workspace,file,deadline(signal)) }
      catch(error){if(error.name==='TimeoutError')fail('TIMEOUT');throw error}
    },
    canCheck:true, canDownload:true, canPreview:!!ctx.sidebarRight, canReveal:false,
    async beginFill(workspace, signal) {
      const stop = deadline(signal)
      if (scope(workspace).id) return
      // An empty project needs one blank, unsubmitted session for the official file API.
      const id = await waitFor(stop, ctx.sessions.create({ workspaceId:workspace.workspaceId, agentPreset:'standard' }))
      await waitFor(stop, ctx.sessions.using(id, {source:'controllerOperation', signal:stop}, async () => {
        if (sessions()[id]?.cwd !== workspace.path) fail('WORKSPACE_CHANGED')
      }))
    },
    async fill(action, { workspace, ...input }, signal) {
      const id = scope(workspace).id || fail('NO_SESSION')
      const stop = deadline(signal, ['generate','omniGenerate','omniEdit','omniConfirm'].includes(action) ? 245000 :
        ['discover','tasks','omniSearch','omniRecent','omniReturnPreview','omniReturnConfirm','omniEvidence','omniForms','omniOnline','omniAttachments','omniOpen'].includes(action) ? 95000 : 32000)
      const api = ctx.remote.productPmKnowledge
      if (!api?.fillAction) fail('UNAVAILABLE')
      const invoke = async () => {
        stop.throwIfAborted()
        scope(workspace, id)
        const result = await waitFor(stop, api.fillAction(id, JSON.stringify({ base:workspace.path, action, input })))
        stop.throwIfAborted()
        scope(workspace, id)
        if (!result?.ok) fail(action==='omniConfirm'||action==='omniReturnConfirm'?'UNKNOWN':'ACCESS_DENIED')
        const response = JSON.parse(result.value)
        if (response.error) fail(response.error)
        return response
      }
      return waitFor(stop, ctx.sessions.using(id, {source:'controllerOperation', signal:stop}, invoke))
    },
    async check(workspace) {
      const id=scope(workspace).id||fail('NO_SESSION')
      await listing(workspace,id,deadline())
    },
    async list(workspace,signal) {
      const {id,ids}=scope(workspace)
      if(!id)return []
      const stop=deadline(signal)
      const data=await listing(workspace,id,stop)
      const rows=data.entries.filter(e=>e.type==='file'&&valid(e.name)&&!/^工作台自检-[0-9a-f]{8}\.docx$/u.test(e.name))
      const files=rows.map(({name,size})=>({name,path:name,size,workspaceId:workspace.workspaceId,workspacePath:workspace.path,origin:'unknown'}))
      if(rows.length) {
        let receipts=[]
        try { receipts=(await call(workspace,id,'receipts',undefined,stop)).receipts }
        catch { stop.throwIfAborted();scope(workspace,id) }
        const byKey=new Map(receipts.map(r=>[r.token,r]))
        const byName=new Map()
        for(const {nameToken,stamp} of receipts)if(nameToken)byName.set(nameToken,Math.max(stamp,byName.get(nameToken)??0))
        if(files.length && ctx.remote.workspaceFiles.stat) {
          let next=0
          await Promise.all(Array.from({length:Math.min(5,files.length)},async()=>{
            while(next<files.length){
              stop.throwIfAborted()
              const file=files[next++]
              let result
              try { result=await waitFor(stop,ctx.remote.workspaceFiles.stat(id,file.path,stop)) }
              catch { stop.throwIfAborted();continue }
              if(!result?.ok||typeof result.value?.version!=='string'||!result.value.version.trim())continue
              file.version=result.value.version
              file.size=result.value.bytes??file.size
              if(!byKey.size)continue
              const record=byKey.get(await receiptKey(file.name,file.version))
              if(!record){
                const stamp=byName.size ? byName.get(await receiptKey(file.name)) : undefined
                // Preserve the last known ordering without claiming a modification time.
                if(stamp!==undefined){file.origin='modified';file.lastGeneratedAt=stamp}
                continue
              }
              file.origin='generated'
              file.updatedAt=record.stamp
              if(ids.includes(record.session)){
                file.sessionId=record.session
                file.sessionTitle=sessions()[record.session]?.title
              }
            }
          }))
        }
      }
      stop.throwIfAborted()
      scope(workspace,id)
      files.sort((a,b)=>(b.updatedAt??b.lastGeneratedAt??0)-(a.updatedAt??a.lastGeneratedAt??0)||a.name.localeCompare(b.name,'zh',{numeric:true}))
      files.truncated=!!data.truncated
      return files
    },
    async reading(workspace,file,signal) {
      const stop=deadline(signal,22000)
      const {id}=await verify(workspace,file,stop)
      const data=await call(workspace,id,'reading',file.path,stop,file.version)
      await verify(workspace,file,stop)
      return data
    },
    async loadSummary(workspace,file,signal) {
      const stop=deadline(signal,20000)
      const {id}=await verify(workspace,file,stop)
      const data=await call(workspace,id,'summary',file.path,stop,file.version)
      await verify(workspace,file,stop)
      return data.summary??''
    },
    async smokeTest(workspace) {
      const id=scope(workspace).id||fail('NO_SESSION')
      const {name}=await call(workspace,id,'smoke',undefined,deadline(null,70000))
      return name
    },
    async preview(workspace,file) {
      const {id}=await verify(workspace,file,deadline())
      const sidebar=ctx.sidebarRight
      if(!sidebar)fail('UNAVAILABLE')
      ctx.uiWorkspace.openSession(id)
      for(let n=0;n<100;n++) {
        await new Promise(resolve=>setTimeout(resolve,30))
        const mounted=sidebar.mounted.getSnapshot()
        if(mounted===id){
          await verify(workspace,file,deadline())
          sidebar.openResource(fileAddressFor(id,workspace.path,file.path))
          return
        }
        if(mounted!==undefined && n>5)fail('WORKSPACE_CHANGED')
      }
      fail('TIMEOUT')
    },
    openProjectSession(workspace,row) {
      if(!row?.id || row.cwd!==workspace.path)fail('WORKSPACE_CHANGED')
      ctx.uiWorkspace.openSession(scope(workspace,row.id).id)
    },
    openSession(workspace,file) {
      if(!file.sessionId)fail('NO_SESSION')
      ctx.uiWorkspace.openSession(bound(workspace,file))
    },
    async download(workspace,file) {
      const stop=deadline(null,60000)
      const {id,version,bytes}=await verify(workspace,file,stop)
      if(!Number.isSafeInteger(bytes)||bytes<1||bytes>50*1024*1024)fail('INVALID_FILE')
      const buffers=[]
      let offset=0
      while(offset<bytes){
        bound(workspace,file)
        const chunk=unpack(await waitFor(stop,ctx.remote.workspaceFiles.readBytes(id,file.path,{range:{offset,length:Math.min(bytes-offset,512*1024)}},stop)))
        if(chunk.version!==version||chunk.offset!==offset||!chunk.data?.byteLength||chunk.bytes!==bytes)fail('WORKSPACE_CHANGED')
        buffers.push(chunk.data)
        offset+=chunk.data.byteLength
      }
      if(offset!==bytes)fail('INVALID_FILE')
      await verify(workspace,file,stop)
      const url=URL.createObjectURL(new Blob(buffers,{type:'application/octet-stream'}))
      try {
        const a=document.createElement('a')
        a.href=url
        a.download=file.name
        a.click()
      } finally { setTimeout(()=>URL.revokeObjectURL(url),15000) }
    },
  }
}
