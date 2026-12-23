/** Inspect and patch a copy of a single Office attachment. No paths, network or Office host. */
import { KnowledgeError } from './errors.ts'
import { EXTRACTED_CHARS } from './limits.ts'
import { sheets } from './ding-local-sheet.ts'
import { check, child, children, commit, escapeXml, no, opening, pack, part, relationships, unpack, walk, yes,
  type Change, type Element, type Package, type Part, type Target, type Visit } from './ding-local-xml.ts'

const attr=(e:Element,k:string)=>e.attrs[e.q.slice(0,-e.tag.length)+k]??e.attrs[k]
const wordHidden=(e:Element)=>['vanish','webHidden','specVanish'].includes(e.tag) && !no(attr(e,'val'))
function hiddenStyles(pkg:Package) {
  const hidden=new Set<string>()
  if(!pkg.names.has('word/styles.xml'))return hidden
  const styles=children(part(pkg,'word/styles.xml').root,'style')
  const byParent=new Map<string,string[]>()
  for(const style of styles) {
    const id=attr(style,'styleId'), based=child(style,'basedOn')
    if(!id)continue
    if([...walk(style)].some(wordHidden))hidden.add(id)
    if(based) {
      const base=attr(based,'val')
      if(!byParent.has(base))byParent.set(base,[])
      byParent.get(base)!.push(id)
    }
  }
  for(const id of hidden)for(const next of byParent.get(id)??[])hidden.add(next)
  return hidden
}

/** Keep unaffected runs and their formatting. The inserted middle takes the first
 * changed run's style, with common prefix and suffix left in their original runs. */
function patchText(p:Part,texts:Element[],before:string,after:string) {
  let start=0,tail=0
  while(start<Math.min(before.length,after.length) && before[start]===after[start])start++
  if(start && /[\uD800-\uDBFF]/u.test(before[start-1]))start--
  while(tail<Math.min(before.length,after.length)-start && before.at(-1-tail)===after.at(-1-tail))tail++
  if(tail && /[\uDC00-\uDFFF]/u.test(before[before.length-tail]))tail--
  const end=before.length-tail, mid=after.slice(start,after.length-tail)
  let offset=0, inserted=false
  for(const t of texts) {
    const left=offset, right=offset+=t.text.length
    if(right<=start && right!==before.length || left>=end && inserted)continue
    const insert=inserted?'':mid
    inserted=true
    const next=t.text.slice(0,Math.max(0,start-left))+insert+t.text.slice(Math.max(0,end-left))
    if(next===t.text)continue
    const open=/^\s|\s$/u.test(next) && t.uri===p.root.uri
      ?opening(p,t,'xml:space','preserve'):p.xml.slice(t.start,t.open).replace(/\/>$/u,'>')
    p.patches.push({start:t.start,end:t.end,value:open+escapeXml(next)+'</'+t.q+'>'})
  }
  check(inserted)
}

function paragraphs(pkg:Package,p:Part,visit:Visit,page=0) {
  const word=page===0
  if(word)check(p.root.tag==='document' && child(p.root,'body'))
  else check(p.root.tag==='sld')
  if(!word && no(p.root.attrs.show))return
  const hidden=word?hiddenStyles(pkg):new Set<string>()
  const items:{target:Target,texts:Element[]}[]=[]
  let number=0,shape=0,fieldDepth=0,heading=''
  function descend(n:Element,label='',box=0) {
    if(['del','moveFrom','AlternateContent','extLst','fldSimple','sdt'].includes(n.tag))return
    if(!word && ['sp','graphicFrame','grpSp','cxnSp'].includes(n.tag)) {
      const nv=n.children.find(e=>e.tag.startsWith('nv'))
      const prop=nv?.children.find(e=>e.tag==='cNvPr')
      if(yes(prop?.attrs.hidden))return
      if(n.tag==='sp' && child(n,'txBody'))box=++shape
      label=prop?.attrs.name?.slice(0,90)||'正文'
    }
    if(n.tag!=='p' || (word ? n.uri!==p.root.uri : !n.uri.endsWith('/drawingml/main') && !n.uri.endsWith('/drawingml/2006/main'))) {
      for(const c of n.children)descend(c,label,box)
      return
    }
    number++
    const texts:Element[]=[]
    let unsafe=fieldDepth>0,style=''
    for(const e of walk(n)) {
      if(e.tag==='fldChar') {
        const action=attr(e,'fldCharType')
        if(action==='begin')fieldDepth++
        if(action==='end')fieldDepth=Math.max(0,fieldDepth-1)
      }
      if(e.tag==='pStyle')style=attr(e,'val')??''
      if(wordHidden(e) || (['rStyle','pStyle'].includes(e.tag) && hidden.has(attr(e,'val'))) ||
        ['tab','br','cr','del','ins','fld','fldChar','fldSimple','instrText','moveFrom','moveTo','object','sdt',
          'AlternateContent','sym','txbxContent','footnoteReference','endnoteReference'].includes(e.tag))unsafe=true
      if(e.tag==='t' && e.uri===n.uri) {
        if(e.children.length)unsafe=true
        texts.push(e)
      }
    }
    if(unsafe || !texts.length)return
    const before=texts.map(e=>e.text).join('')
    if(before.length>32767)return
    const location=word?'第 '+number+' 段':'第 '+page+' 页 · '+(label||'正文')+(box?' · 第 '+box+' 个文本框':'')+' · 第 '+number+' 段'
    const id=word?'word:p'+number:'ppt:'+page+':p'+number
    items.push({texts,target:{id,location,label:label||style||'正文',before,context:heading}})
    if(word && /heading|title|标题/iu.test(style) || !word && items.length===1)heading=before.slice(0,100)
  }
  descend(word?child(p.root,'body')!:p.root)
  for(const [i,{target,texts}] of items.entries()) {
    target.context=[target.context,items[i-1]?.target.before.slice(0,140),items[i+1]?.target.before.slice(0,140)]
      .filter((s,j,a)=>s && a.indexOf(s)===j).join(' ｜ ')
    visit(target,after=>patchText(p,texts,target.before,after))
  }
  commit(pkg,p)
}

function scan(pkg:Package,name:string,visit:Visit,requested?:Set<string>) {
  if(/\.xlsx$/iu.test(name))return sheets(pkg,visit,requested)
  if(/\.docx$/iu.test(name)) {
    if(pkg.names.has('word/settings.xml')) {
      const settings=part(pkg,'word/settings.xml').root
      const protection=child(settings,'documentProtection')
      check(!protection || no(attr(protection,'enforcement')),'此文档已受保护，请在原应用中修改。')
    }
    return paragraphs(pkg,part(pkg,'word/document.xml'),visit)
  }
  check(/\.pptx$/iu.test(name),'仅支持 .docx、.pptx 和 .xlsx 附件。')
  const doc=part(pkg,'ppt/presentation.xml'), list=child(doc.root,'sldIdLst')
  check(doc.root.tag==='presentation' && list)
  const links=relationships(pkg,doc.name), seen=new Set<string>()
  for(const [i,slide] of children(list,'sldId').entries()) {
    const path=links.get(slide.attrs['r:id'])
    check(path && /^ppt\/slides\/[^/]+\.xml$/iu.test(path) && !seen.has(path.toLowerCase()))
    seen.add(path.toLowerCase())
    paragraphs(pkg,part(pkg,path),visit,i+1)
  }
}
async function safe<T>(signal:AbortSignal,task:()=>Promise<T>) {
  try { signal.throwIfAborted(); return await task() }
  catch(e) {
    signal.throwIfAborted()
    if(e instanceof KnowledgeError)throw e
    throw new KnowledgeError('ding-local','无法核验附件结构，请确认原文件可正常打开且未加密。')
  }
}
export async function inspectLocal(name:string,bytes:Buffer,signal:AbortSignal):Promise<{targets:Target[],partial?:boolean}> {
  return safe(signal,async()=>{
    const pkg=await unpack(bytes,signal), targets:Target[]=[]
    let size=0, truncated=false
    const partial=scan(pkg,name,t=>{
      if(targets.length>=24000 || (size+=t.before.length+t.context.length+t.label.length)>EXTRACTED_CHARS)truncated=true
      else targets.push(t)
    })
    return partial || truncated ? {targets,partial:true} : {targets}
  })
}

export async function applyLocal(name:string,bytes:Buffer,changes:Change[],signal:AbortSignal):Promise<Buffer> {
  return safe(signal,async()=>{
    const plan=new Map<string,Change>()
    let size=0
    check(Array.isArray(changes) && changes.length>0 && changes.length<=512,'请一次确认 1 至 512 个修改位置。')
    for(const item of changes) {
      check(item && typeof item.id==='string' && item.id.length<=100 && !plan.has(item.id) &&
        typeof item.before==='string' && typeof item.after==='string' && item.before.length<=32767 &&
        item.after.length<=32767 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u.test(item.after)
        && (size+=item.before.length+item.after.length)<=EXTRACTED_CHARS,'修改位置重复或内容不符合附件格式，请重新选择。')
      plan.set(item.id,{...item})
    }
    const apply=(pkg:Package,verify=false)=>{
      const found=new Set<string>()
      scan(pkg,name,(target,write)=>{
        const change=plan.get(target.id)
        if(!change)return
        check(!found.has(change.id) && target.before===(verify?change.after:change.before),
          verify?'副本回读结果不一致，未生成文件。':'原文已变化，请重新打开附件后确认。')
        found.add(change.id)
        if(!verify && change.before!==change.after)write(change.after)
      },new Set(plan.keys()))
      check(found.size===plan.size,'所选位置不存在、已隐藏或受保护，请重新选择。')
    }
    const pkg=await unpack(bytes,signal)
    apply(pkg)
    const result=pack(pkg), readback=await unpack(result,signal)
    check(pkg.files.size===readback.files.size)
    for(const [path,data] of pkg.files)check(readback.files.get(path)?.equals(data))
    apply(readback,true)
    return result
  })
}
