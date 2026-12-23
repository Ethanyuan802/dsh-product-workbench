/** Resolve an editable original from a task. Only opaque choices and display
 * metadata leave the host. Never turn a client path into a download request. */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { readDingAttachment, readDingSelf, sameDingAttachment, searchDingContext, type DingCandidate } from './ding-context.ts'
import { taskCutoff, unsafeTaskSource } from './ding-evidence.ts'
import { executable, noticeDigest, resolveDingNotice } from './ding-read.ts'
import { KnowledgeError } from './errors.ts'
import { checkAttachment } from './ding-attachments-check.ts'

type Kind = 'word'|'ppt'
type Input = {notificationId:string,asOf:string,kind:Kind,formKey?:string,discoveryId?:string}
type Anchor = NonNullable<ReturnType<typeof resolveDingNotice>>
type Choice = {key:string,item:DingCandidate}
type Snapshot = {
  workspace:string, notificationId:string, asOf:string, kind:Kind, expires:number,
  forms:Choice[], partial:boolean, selected?:{choice:Choice,bytes:Buffer}
}
const snapshots=new Map<string,Snapshot>()
const options=z.object({notificationId:z.string().uuid(),asOf:z.string().max(16).default(''),kind:z.enum(['word','ppt']),
  formKey:z.string().uuid().optional(),discoveryId:z.string().uuid().optional()})
const stale=():never=>{throw new KnowledgeError('DISCOVERY','任务或原附件已变化，请重新查找。')}
const norm=(s:string)=>s.normalize('NFKC').replace(/\s+/gu,'').toLowerCase()
const referenceName=/参考|样例|示例|范例|范文|往期|往年|上期|上月|上周|上次|旧版|旧稿|历史|前版|存档|归档|仅供|已反馈|已完成|报送件|已交付|交付稿|回执稿|(?:^|[^a-z])(?:reference|example|sample|archive|previous|old)(?:$|[^a-z])/iu
const sourceHint=/仅供参考|仅作参考|供参考|作为参考|作参考|无需修改|不用修改|请勿修改|不要修改|参考材料|参考附件|参考资料/u
const editHint=/填报|填写|填入|回填|编辑|修改|更新|补充|补齐|补全|完善|待填|待改/u

// An issuer can send a reference document alongside an editable document of
// the same type. Respect explicit attachment numbers/titles before type clues.
function referenceOnly(name:string,kind:Kind,anchor:Anchor) {
  const stem=norm(name).slice(0,-5)
  if(referenceName.test(stem))return true
  if(anchor.fileOnly)return false
  const text=norm(anchor.taskText!)
  const clauses=text.split(/[,。;!]|(?:并且|同时|另请|并|然后|再)(?=(?:请)?(?:参考|参照|填写|更新|修改|完善|补充|编辑))/u)
  const marker=stem.match(/附件[一二三四五六七八九十\d]+/u)?.[0]
  const title=stem.replace(/^附件[一二三四五六七八九十\d]*[、:._-]*/u,'')
  const type=kind==='word'?/word|docx?|书面材料|文档/u:/pptx?|powerpoint|胶片|幻灯片|演示文稿/u
  const numbered=marker?clauses.filter(c=>c.match(/附件[一二三四五六七八九十\d]+/gu)?.includes(marker)):[]
  const named=numbered.length?numbered:clauses.filter(c=>title.length>=3&&c.includes(title))
  const typed=clauses.filter(c=>type.test(c))
  const relevant=named.length?named:typed.length?typed:clauses.filter(c=>c.includes('附件'))
  if(relevant.some(c=>sourceHint.test(c)))return true
  if(!named.length&&!typed.length&&/附件(?:仅供|仅作|作为|供)参考/u.test(text))return true
  if(relevant.some(c=>editHint.test(c)))return false
  if(relevant.some(c=>/参考|参照|借鉴|对照|阅读/u.test(c)))return true
  return !named.length && !typed.length && sourceHint.test(text) && !editHint.test(text)
}

function candidates(items:DingCandidate[],anchor:Anchor,kind:Kind,until:number) {
  const extension=kind==='word'?/\.docx$/iu:/\.pptx$/iu
  const refs=(anchor.taskRefs??[]).filter(r=>r.ms<=until && Math.abs(r.ms-anchor.ms)<=600_000 &&
    extension.test(r.name) && r.name.length<245 && !unsafeTaskSource(r.name) && !referenceOnly(r.name,kind,anchor))
  // taskAttachment is set only after the host checked chat, sender, timestamp,
  // message, resource and filename. Mixed-sender collisions are never eligible.
  const issuer=refs.filter(r=>r.senderId===anchor.senderId && !refs.some(other=>
    other.senderId!==r.senderId && other.name===r.name && other.ms===r.ms))
  const found=items.filter(i=>i.taskAttachment && i.sameChat && i.nearNotice && i.mine===false &&
    issuer.some(r=>i.fileName===r.name && i.ms===r.ms))
  return {found,missing:found.length!==issuer.length}
}

function revoke(notificationId:string) {
  for(const [key,s] of snapshots)if(s.notificationId===notificationId)snapshots.delete(key)
}
function save(id:string,s:Snapshot) {
  const now=Date.now()
  if(s.expires<=now||!resolveDingNotice(s.notificationId))return stale()
  for(const [key,item] of snapshots)if(item.expires<=now)snapshots.delete(key)
  // Separate lists from byte caches. Listing tasks must not displace a preview.
  const similar=[...snapshots].filter(([,item])=>!!item.selected===!!s.selected)
  if(similar.length>=5)snapshots.delete(similar[0][0])
  snapshots.set(id,s)
  setTimeout(()=>snapshots.delete(id),s.expires-now).unref()
}
function get(id:string,workspace:string,notificationId:string,asOf:string) {
  const s=snapshots.get(id)
  if(!s||s.workspace!==workspace||s.notificationId!==notificationId||s.asOf!==asOf||
    s.expires<=Date.now()||!resolveDingNotice(notificationId))return stale()
  return s
}
function response(discoveryId:string,s:Snapshot) {
  const name=s.selected?.choice.item.fileName
  return {discoveryId,partial:s.partial,
    forms:s.forms.map(({key,item})=>({key,name:item.fileName!,date:item.time,...(item.size?{size:item.size}:{})})),
    template:name?{path:'钉钉·'+name,name,version:'ding:'+discoveryId}:undefined}
}

export async function discoverAttachments(workspace:string,input:Input,signal:AbortSignal) {
  signal.throwIfAborted()
  const {notificationId,asOf,kind,formKey,discoveryId}=options.parse(input)
  const anchor=resolveDingNotice(notificationId)
  if(!anchor||anchor.workspace!==workspace||!anchor.ownerDigest||!anchor.senderId||!anchor.taskText||
    noticeDigest(anchor.taskText)!==anchor.digest||!!formKey!==!!discoveryId)return stale()
  const until=taskCutoff(asOf,anchor)
  const root=discoveryId?get(discoveryId,workspace,notificationId,asOf):undefined
  const chosen=root?.forms.find(f=>f.key===formKey)
  if(root&&(!chosen||root.kind!==kind))return stale()
  try {
    const context=await searchDingContext({noticeId:notificationId,keywords:[],until},signal)
    signal.throwIfAborted()
    if(resolveDingNotice(notificationId)!==anchor)return stale()
    const {found,missing}=candidates(context.items,anchor,kind,until)
    // Do not auto-open a remaining file when another version disappeared.
    for(const [key,s] of snapshots) {
      const selected=s.selected?.choice
      if(selected&&s.notificationId===notificationId&&s.kind===kind&&s.asOf===asOf&&
        (!context.partial||selected.key===chosen?.key)&&
        !found.some(i=>sameDingAttachment(i,selected.item)))snapshots.delete(key)
    }
    const forms=root?.forms??found.map(item=>({key:randomUUID(),item}))
    const id=randomUUID()
    const s:Snapshot={workspace,notificationId,asOf,kind,expires:anchor.expires,
      forms,partial:context.partial||missing||!!root?.partial}
    const choice=chosen??(!missing&&forms.length===1?forms[0]:undefined)
    if(choice) {
      // Always re-resolve a selected handle, even after a failed attempt.
      const item=found.find(i=>sameDingAttachment(i,choice.item))
      if(!item)return stale()
      const bytes=await readDingAttachment(item,signal)
      await checkAttachment(kind,bytes,signal)
      const me=await readDingSelf(await executable(),signal)
      signal.throwIfAborted()
      if(!me||noticeDigest(me)!==anchor.ownerDigest) {
        revoke(notificationId)
        return stale()
      }
      // Replaced contents with unchanged card metadata still require a new
      // selection. Never let an obsolete preview authorize an old version.
      for(const [key,cached] of snapshots)if(cached.selected&&
        sameDingAttachment(cached.selected.choice.item,item)&&!cached.selected.bytes.equals(bytes))snapshots.delete(key)
      s.selected={choice,bytes}
    }
    if(discoveryId)get(discoveryId,workspace,notificationId,asOf)
    save(id,s)
    return response(id,s)
  } catch(error) {
    signal.throwIfAborted()
    if(error instanceof KnowledgeError&&['ding-notice','ding-auth'].includes(error.details.reason))revoke(notificationId)
    throw error
  }
}

export function boundAttachment(workspace:string,form:string,formVersion:string,notificationId:string,asOf:string):Buffer {
  if(!formVersion.startsWith('ding:'))return stale()
  const selected=get(formVersion.slice(5),workspace,notificationId,asOf).selected
  if(!selected||form!=='钉钉·'+selected.choice.item.fileName)return stale()
  return Buffer.from(selected.bytes)
}
