import { check, child, children, part, relationships, unpack } from './ding-local-xml.ts'
import { KnowledgeError } from './errors.ts'

/** Opening the original need not run the editor. Verify the OPC root,
 * declared type and actual document / presentation before caching its bytes. */
export async function checkAttachment(kind:'word'|'ppt',bytes:Buffer,signal:AbortSignal) {
  try {
    const pkg=await unpack(bytes,signal)
    const rels=part(pkg,'_rels/.rels').root
    const main=children(rels,'Relationship').filter(e=>e.attrs.Type?.endsWith('/officeDocument'))
    const path=kind==='word'?'word/document.xml':'ppt/presentation.xml'
    check(rels.tag==='Relationships'&&main.length===1&&main[0].attrs.TargetMode!=='External'&&
      main[0].attrs.Target?.replace(/^\//u,'')===path)
    const manifest=part(pkg,'[Content_Types].xml').root
    const type=kind==='word'?'wordprocessingml.document':'presentationml.presentation'
    const declarations=children(manifest,'Override').filter(e=>e.attrs.PartName==='/'+path)
    check(manifest.tag==='Types'&&declarations.length===1&&
      declarations[0].attrs.ContentType==='application/vnd.openxmlformats-officedocument.'+type+'.main+xml')
    const root=part(pkg,path).root
    if(kind==='word') {
      check(root.tag==='document'&&child(root,'body'))
    } else {
      const list=child(root,'sldIdLst')
      check(root.tag==='presentation'&&list)
      const slides=children(list,'sldId')
      const targets=relationships(pkg,path)
      const seen=new Set<string>()
      check(slides.length)
      for(const slide of slides) {
        const name=targets.get(slide.attrs['r:id'])
        check(name&&/^ppt\/slides\/[^/]+\.xml$/iu.test(name)&&!seen.has(name))
        seen.add(name)
        check(part(pkg,name).root.tag==='sld')
      }
    }
    signal.throwIfAborted()
  }catch{
    signal.throwIfAborted()
    throw new KnowledgeError('ding-attachment','无法核实附件格式或结构，请检查原件。')
  }
}
