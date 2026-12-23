/** Bounded, in-memory OPC reader. Nothing in the package is executed or extracted to disk. */
import { crc32 } from 'node:zlib'
import { posix } from 'node:path'
import type { Readable } from 'node:stream'
import yauzl, { type Entry, type ZipFile } from 'yauzl'
import { SaxesParser } from 'saxes'
import { zipSync } from 'fflate'
import { KnowledgeError } from './errors.ts'
import { FILE_BYTES, OFFICE_ENTRY_COUNT, OFFICE_XML_BYTES } from './limits.ts'

export type Target = { id:string, location:string, label:string, before:string, context:string }
export type Change = Pick<Target,'id'|'before'> & { after:string }
export type Part = { name:string, xml:string, root:Element, patches:Patch[] }
type Patch = { start:number, end:number, value:string }
export type Element = {
  q:string, tag:string, uri:string, attrs:Record<string,string>, children:Element[],
  text:string, start:number, open:number, close:number, end:number
}
export type Package = { files:Map<string,Buffer>, names:Map<string,string>, signal:AbortSignal }
type Reader = ZipFile & {
  eachEntry():AsyncIterable<Entry>
  openReadStreamPromise(entry:Entry):Promise<Readable>
}
export function check(value:unknown, message='附件结构不完整或暂不支持安全修改，请检查原件。'):asserts value {
  if(!value) throw new KnowledgeError('ding-local', message)
}
const limit = '附件内容过大，请缩小文件后重试。'
const decoder = new TextDecoder('utf-8',{ fatal:true, ignoreBOM:true })

export async function unpack(bytes:Buffer, signal:AbortSignal):Promise<Package> {
  signal.throwIfAborted()
  check(bytes.length <= FILE_BYTES,limit)
  const zip=await new Promise<Reader>((resolve,reject)=>{
    yauzl.fromBuffer(bytes,{ lazyEntries:true,strictFileNames:true,validateEntrySizes:true },
      (error,file)=>error ? reject(error) : resolve(file as Reader))
  })
  const files=new Map<string,Buffer>(), names=new Map<string,string>()
  let total=0, xmlBytes=0
  try {
    check(zip.entryCount <= OFFICE_ENTRY_COUNT,limit)
    for await(const entry of zip.eachEntry()) {
      signal.throwIfAborted()
      const name=entry.fileName, key=name.toLowerCase()
      check(name.length>0 && name.length<=512 && !names.has(key) && !entry.isEncrypted()
        && !/[\\:\x00-\x1f]/u.test(name) && posix.normalize(name)===name && name!=='__proto__')
      check(!/(?:^|\/)(?:_xmlsignatures\/|vbaproject\.bin$)/u.test(key),'带签名或宏的附件请在原应用中修改。')
      names.set(key,name)
      const xml=/\.(?:xml|rels)$/u.test(key)
      total+=entry.uncompressedSize
      if(xml) xmlBytes+=entry.uncompressedSize
      check(total<=96*1024*1024 && xmlBytes<=OFFICE_XML_BYTES,limit)
      const stream=await zip.openReadStreamPromise(entry)
      const chunks:Buffer[]=[]
      let size=0
      for await(const chunk of stream) {
        signal.throwIfAborted()
        size+=chunk.length
        check(size<=entry.uncompressedSize,limit)
        chunks.push(chunk)
      }
      const data=Buffer.concat(chunks,size)
      check(size===entry.uncompressedSize && crc32(data)===entry.crc32)
      if(xml) {
        const source=decoder.decode(data)
        check(!/<!\s*(?:DOCTYPE|ENTITY)|\x00/iu.test(source),'附件含不支持的 XML 声明或编码。')
        if(key==='[content_types].xml') check(!/macroenabled|vbaproject/iu.test(source))
      }
      files.set(name,data)
    }
    check(names.has('[content_types].xml') && names.has('_rels/.rels'))
    return {files,names,signal}
  } finally { zip.close() }
}

/** UTF-16 source offsets are supplied by saxes, including CRLF and astral characters.
 * Only the selected ranges are spliced. Unrelated tags, namespaces and whitespace survive. */
export function part(pkg:Package, path:string):Part {
  pkg.signal.throwIfAborted()
  const name=pkg.names.get(path.toLowerCase())
  check(name && /\.(?:xml|rels)$/iu.test(name))
  const xml=decoder.decode(pkg.files.get(name))
  const sax=new SaxesParser({xmlns:true})
  const stack:Element[]=[]
  let root:Element|undefined, count=0
  sax.on('doctype',()=>check(false))
  sax.on('xmldecl',d=>check(!d.encoding || /^utf-?8$/iu.test(d.encoding)))
  sax.on('opentag',tag=>{
    check(++count<=220000 && stack.length<96,limit)
    const attrs:Record<string,string>=Object.create(null)
    for(const a of Object.values(tag.attributes)) {
      if(a.prefix==='xmlns') continue
      attrs[a.name]=a.value
      if(a.local==='id' && a.uri.endsWith('/relationships')) attrs['r:id']=a.value
    }
    const e:Element={q:tag.name,tag:tag.local,uri:tag.uri,attrs,children:[],text:'',
      start:xml.lastIndexOf('<',sax.position-1),open:sax.position,close:0,end:0}
    if(stack.length) stack.at(-1)!.children.push(e)
    else root=e
    stack.push(e)
  })
  const text=(s:string)=>{ if(stack.length) stack.at(-1)!.text+=s }
  sax.on('text',text)
  sax.on('cdata',text)
  sax.on('closetag',tag=>{
    const e=stack.pop()!
    e.end=sax.position
    e.close=tag.isSelfClosing?e.open:xml.lastIndexOf('<',e.end-1)
  })
  sax.write(xml).close()
  check(root)
  return {name,xml,root,patches:[]}
}
export const children=(node:Element,tag:string)=>node.children.filter(n=>n.tag===tag && n.uri===node.uri)
export const child=(node:Element,tag:string)=>node.children.find(n=>n.tag===tag && n.uri===node.uri)
export function* walk(node:Element):Generator<Element> {
  yield node
  for(const c of node.children) yield* walk(c)
}
export const yes=(s:string|undefined)=>/^(1|true|on)$/iu.test(s??'')
export const no=(s:string|undefined)=>/^(0|false|off)$/iu.test(s??'')
export const escapeXml=(s:string)=>s.replace(/&/gu,'&amp;').replace(/</gu,'&lt;').replace(/>/gu,'&gt;').replace(/\r/gu,'&#13;')
export function relationships(pkg:Package,path:string) {
  const dir=posix.dirname(path), rel=part(pkg,posix.join(dir,'_rels',posix.basename(path)+'.rels'))
  const links=new Map<string,string>()
  for(const r of children(rel.root,'Relationship')) {
    const {Id,Target,TargetMode}=r.attrs
    if(TargetMode==='External')continue
    check(Id && Target && !links.has(Id))
    const target=decodeURIComponent(Target)
    links.set(Id,posix.resolve('/',dir,target).slice(1))
  }
  return links
}
export function commit(pkg:Package,p:Part) {
  if(!p.patches.length) return
  const out:string[]=[]
  let cursor=0
  for(const {start,end,value} of p.patches.sort((a,b)=>a.start-b.start||a.end-b.end)){
    check(cursor<=start && start<=end && end<=p.xml.length)
    out.push(p.xml.slice(cursor,start),value)
    cursor=end
  }
  out.push(p.xml.slice(cursor))
  pkg.files.set(p.name,Buffer.from(out.join('')))
}
export function pack(pkg:Package) {
  pkg.signal.throwIfAborted()
  const files:Record<string,Buffer>=Object.create(null)
  for(const [name,bytes] of pkg.files) files[name]=bytes
  return Buffer.from(zipSync(files,{level:4}))
}
/** Replace one literal attribute, without matching attribute-like text inside quoted values. */
export function opening(p:Part,e:Element,attr:string,value:string) {
  let found=false
  const tag=p.xml.slice(e.start,e.open).replace(/\/?\s*>$/u,'').replace(
    /(\s+)([^\s=]+)\s*=\s*(?:"[^"]*"|'[^']*')/gu,(s,space,k)=>{
      if(k!==attr) return s
      found=true
      return space+k+'="'+value+'"'
    })
  return (found ? tag : tag+' '+attr+'="'+value+'"')+'>'
}
export type Visit = (target:Target, write:(after:string)=>void)=>void
