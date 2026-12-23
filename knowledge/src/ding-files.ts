/** Owner-initiated file access. Only a pinned top-level Office file or a verified attachment. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-fs'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants, type BigIntStats } from 'node:fs'
import { open, lstat, link, unlink, realpath, readFile } from 'node:fs/promises'
import { join, extname, isAbsolute, dirname } from 'node:path'
import { KnowledgeError } from './errors.ts'
import { boundVirtualForm } from './fill-discovery.ts'
import { boundAttachment } from './ding-attachments.ts'
import { extractOnlineUrl } from './ding-intent.ts'
import { FILE_BYTES } from './limits.ts'

type Ref={kind:'word'|'excel'|'ppt'|'online',notificationId:string,asOf:string,form:string,formVersion:string,copyToken?:string}
type Copy={workspace:string,name:string,root:string,ref:string,expires:number,
  notificationId:string,original:string,digest:string,size:number,version?:string}
const copies=new Map<string,Copy>()
const opened=new WeakMap<object,{workspace:string,ref:string,token?:string}>()
const fail=(code='WORKSPACE_CHANGED'):never=>{throw new KnowledgeError(code,code)}
const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex')
const identity=(r:Ref)=>JSON.stringify([r.notificationId,r.asOf,r.kind,r.form,r.formVersion])
function validate(name:string,kind:Ref['kind']) {
  if(!/^(?!~\$)(?!\.)(?!.*[\\/:*?"<>|\p{C}]).+\.(xlsx|docx|pptx)$/iu.test(name)||
    /^(?:con|prn|nul|aux|com\d|lpt\d)\./iu.test(name)||
    extname(name).toLowerCase()!==({excel:'.xlsx',word:'.docx',ppt:'.pptx',online:''})[kind])fail('INVALID_FILE')
}
async function project(ctx:Context,workspace:string,signal:AbortSignal){
  const root=await ctx.fs.resolve(workspace,{signal})
  const path=ctx.fs.processPath(root)
  if(!isAbsolute(path)||!isAbsolute(workspace)||await realpath(workspace)!==await realpath(path))return fail()
  return {root,path:await realpath(path)}
}
export async function readOriginal(ctx:Context,workspace:string,r:Ref,signal:AbortSignal) {
  const {root,path}=await project(ctx,workspace,signal)
  const copy=r.copyToken?copies.get(r.copyToken):undefined
  if(r.copyToken&&(!copy||copy.workspace!==workspace||copy.root!==path||copy.ref!==identity(r)||copy.expires<=Date.now()))return fail('STALE_CHANGE')
  const remote=!copy&&r.formVersion.startsWith('ding:')
  const name=copy?.name??(remote?r.form.replace(/^钉钉·/u,''):r.form)
  validate(name,r.kind)
  if(!r.formVersion||!copy&&!remote&&r.asOf)return fail('INVALID_FILE')
  const read=async()=>{
    signal.throwIfAborted()
    if((await project(ctx,workspace,signal)).path!==path)return fail()
    if(remote) {
      if(!r.notificationId)return fail()
      return Buffer.from((r.kind==='excel'?boundVirtualForm:boundAttachment)(workspace,r.form,r.formVersion,r.notificationId,r.asOf))
    }
    const info=await ctx.fs.lstat(name,{cwd:workspace},signal)
    if(!info||info.type!=='file'||!copy&&info.version!==r.formVersion)return fail()
    const file=await ctx.fs.resolve(name,{cwd:workspace,signal})
    if(!ctx.fs.contains(root,file)||await realpath(ctx.fs.processPath(file))!==join(path,name))return fail()
    const data=Buffer.from(await ctx.fs.readBytes(file,signal,FILE_BYTES))
    if((await ctx.fs.lstat(name,{cwd:workspace},signal))?.version!==info.version)return fail()
    return data
  }
  const bytes=await read(),digest=sha(bytes)
  const recheck=async()=>{
    if(sha(await read())!==digest)return fail()
  }
  const file={name,bytes,path,remote,recheck,digest}
  if(remote||copy)opened.set(file,{workspace,ref:identity(r),token:r.copyToken})
  return file
}

type File=Awaited<ReturnType<typeof readOriginal>>
function outputName(name:string,suffix:string) {
  const ext=extname(name)
  const stem=name.slice(0,-ext.length).replace(/_副本_[a-f\d]{10}$/u,'')
  return Array.from(stem).slice(0,46).join('')+'_'+suffix+ext
}
// Write privately, then atomically create a new directory entry without replacing an existing file.
async function publish(file:File,name:string,data:Buffer,signal:AbortSignal,readonly=false) {
  const tmp=join(file.path,'.pm-'+randomUUID()+'.tmp')
  const to=join(file.path,name)
  if(dirname(to)!==file.path||data.length>FILE_BYTES)return fail('SAVE_FAILED')
  await file.recheck()
  signal.throwIfAborted()
  const handle=await open(tmp,'wx',0o600).catch(()=>fail('SAVE_FAILED'))
  try{
    try{
      await handle.writeFile(data,{signal})
      await handle.sync()
      if(readonly)await handle.chmod(0o400)
    }finally{await handle.close()}
    signal.throwIfAborted()
    if(await realpath(file.path)!==file.path)return fail()
    await link(tmp,to)
    if(!(await readFile(to)).equals(data))return fail('SAVE_FAILED')
  }catch(e){signal.throwIfAborted();if(e instanceof KnowledgeError)throw e;return fail('SAVE_FAILED')}
  finally {await unlink(tmp).catch(()=>{})}
  return to
}
async function verifiedOrigin(workspace:string,r:Ref,file:File,signal:AbortSignal) {
  const source=opened.get(file)
  if(!source||source.workspace!==workspace||source.ref!==identity(r)||source.token!==r.copyToken||
     !r.notificationId||!r.formVersion.startsWith('ding:')||!r.form.startsWith('钉钉·'))return ''
  if(!r.copyToken)return file.remote&&file.name===r.form.slice(3)?file.name:''
  const prior=returnCopyMetadata(workspace,r.notificationId,r.copyToken)
  if(!prior||prior.original!==r.form.slice(3)||file.name!==prior.name||prior.digest!==file.digest)return ''
  const snapshot=await readReturnCopy(workspace,r.notificationId,r.copyToken,signal)
  return snapshot.bytes.equals(file.bytes)?prior.original:''
}
export async function saveCopy(workspace:string,r:Ref,file:File,data:Buffer,signal:AbortSignal){
  const name=outputName(file.name,'副本_'+randomUUID().replaceAll('-','').slice(0,10))
  const path=await publish(file,name,data,signal)
  // Lack of a stable file identity disables sending, never a successful save.
  const original=await verifiedOrigin(workspace,r,file,signal).catch(()=>'')
  const version=original?await lstat(path,{bigint:true}).then(fileVersion,()=>undefined):undefined
  const copyToken=randomUUID()
  for(const [token,c] of copies){
    if(c.expires<=Date.now())copies.delete(token)
    else if(c.workspace===workspace&&r.notificationId&&c.notificationId===r.notificationId)c.version=undefined
  }
  while(copies.size>=256)copies.delete(copies.keys().next().value!)
  copies.set(copyToken,{name,root:file.path,workspace,ref:identity(r),expires:Date.now()+1800000,
    notificationId:r.notificationId,original,digest:sha(data),size:data.length,version})
  return {name,copyToken}
}

function fileVersion(info:BigIntStats) {
  if(!info.isFile()||info.nlink!==1n||!info.ino)return
  return [info.dev,info.ino,info.size,info.mtimeNs,info.ctimeNs,info.birthtimeNs].join(':')
}
/** Only host-issued tokens for copies made from verified DingTalk originals qualify. */
export function returnCopyMetadata(workspace:string,notificationId:string,copyToken:string) {
  const c=copies.get(copyToken)
  if(!c||c.workspace!==workspace||!notificationId||c.notificationId!==notificationId||
    !c.original||!c.version||c.expires<=Date.now()||!c.size||c.size>FILE_BYTES)return
  const {name,original,digest,version,expires}=c
  return {name,original,digest,version,expires}
}
/** Check the saved inode and content. The sender receives only these bytes, never a workspace path. */
export async function readReturnCopy(workspace:string,notificationId:string,copyToken:string,signal:AbortSignal) {
  const stale=()=>fail('STALE_CHANGE')
  signal.throwIfAborted()
  const meta=returnCopyMetadata(workspace,notificationId,copyToken)
  const c=copies.get(copyToken)
  if(!c||!meta)return stale()
  const path=join(c.root,c.name)
  const check=async()=>{
    signal.throwIfAborted()
    if(copies.get(copyToken)!==c||c.expires<=Date.now()||c.version!==meta.version||dirname(path)!==c.root||
      await realpath(workspace)!==c.root||await realpath(path)!==path||
      fileVersion(await lstat(path,{bigint:true}))!==meta.version)return stale()
  }
  await check()
  const handle=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0))
  try {
    const verify=async()=>{
      const info=await handle.stat({bigint:true})
      if(fileVersion(info)!==meta.version||info.size!==BigInt(c.size))return stale()
    }
    await verify()
    const bytes=Buffer.alloc(c.size)
    let offset=0
    while(offset<bytes.length){
      signal.throwIfAborted()
      const {bytesRead}=await handle.read(bytes,offset,bytes.length-offset,offset)
      if(!bytesRead)return stale()
      offset+=bytesRead
    }
    await verify()
    await check()
    if(sha(bytes)!==meta.digest)return stale()
    return {kind:'local' as const,name:c.name,bytes,digest:meta.digest}
  } finally {await handle.close()}
}
async function launch(target:string,signal:AbortSignal){
  // The Windows command is fixed. No filename, URL or model output is interpreted as shell text.
  const win=process.platform==='win32'
  const exe=win?join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'):
    process.platform==='darwin'?'/usr/bin/open':'/usr/bin/xdg-open'
  const args=win?['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop'; Start-Process -FilePath $env:PM_OPEN_ITEM"]:[target]
  await new Promise<void>((ok,bad)=>{
    execFile(exe,args,{shell:false,windowsHide:true,signal,timeout:14000,
      env:win?{...process.env,PM_OPEN_ITEM:target}:process.env},err=>err?bad(new KnowledgeError('OPEN_FAILED','OPEN_FAILED')):ok())
  })
}
export async function openOriginal(file:File,signal:AbortSignal){
  let name=file.name
  if(file.remote){
    name=outputName(name,'原件_'+file.digest.slice(0,12))
    const to=join(file.path,name)
    const prior=await lstat(to).catch((e:NodeJS.ErrnoException)=>e.code==='ENOENT'?undefined:fail())
    if(!prior)await publish(file,name,file.bytes,signal,true)
    else if(!prior.isFile()||prior.size!==file.bytes.length||sha(await readFile(to))!==file.digest)return fail()
  }
  await file.recheck()
  await launch(join(file.path,name),signal)
  return {opened:true,name}
}
export async function openLink(url:string,signal:AbortSignal){
  if(!url||extractOnlineUrl(url)!==url)return fail('INVALID_FILE')
  await launch(url,signal)
  return {opened:true,name:url.startsWith('https://docs.qq.com/')?'腾讯文档':'钉钉文档'}
}
