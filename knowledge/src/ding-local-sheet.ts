import { EXTRACTED_CHARS } from './limits.ts'
import { check, child, children, commit, escapeXml, no, opening, part, relationships, yes,
  type Element, type Package, type Part, type Visit } from './ding-local-xml.ts'

const letters=(n:number):string=>n ? letters(Math.floor((n-1)/26))+String.fromCharCode(65+(n-1)%26) : ''
function address(ref:string) {
  const m=/^([A-Z]{1,3})([1-9]\d{0,6})$/u.exec(ref)
  check(m)
  const col=[...m[1]].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0), row=Number(m[2])
  check(col<=16384 && row<=1048576)
  return {col,row}
}
function range(ref:string) {
  const [start,end,...extra]=ref.split(':')
  const a=address(start), b=address(end??start)
  check(!extra.length && a.row<=b.row && a.col<=b.col)
  return {a,b}
}
const rich=(e?:Element)=>e ? e.children.map(c=>c.tag==='t'?c.text:c.tag==='r'?child(c,'t')?.text??'':'').join('') : ''
const decoded=(s:string)=>s.replace(/_x([0-9a-f]{4})_/giu,(_,n)=>String.fromCharCode(parseInt(n,16)))
function value(c:Element, shared:string[]) {
  const v=child(c,'v')?.text??''
  if(c.attrs.t==='s' && v!=='') {
    check(/^\d+$/u.test(v) && shared[Number(v)]!==undefined)
    return shared[Number(v)]
  }
  return decoded(c.attrs.t==='inlineStr'?rich(child(c,'is')):v)
}
function hiddenStyles(pkg:Package) {
  const hidden=new Set<string>()
  if(!pkg.names.has('xl/styles.xml')) return hidden
  const styles=part(pkg,'xl/styles.xml').root
  const formats=child(styles,'numFmts'), xfs=child(styles,'cellXfs')
  const ids=new Set(formats?children(formats,'numFmt').filter(e=>/^\s*;\s*;\s*;\s*$/u.test(e.attrs.formatCode)).map(e=>e.attrs.numFmtId):[])
  if(xfs) children(xfs,'xf').forEach((e,i)=>{
    if(ids.has(e.attrs.numFmtId) || yes(child(e,'protection')?.attrs.hidden)) hidden.add(String(i))
  })
  return hidden
}
type SheetRow={node:Element,cells:Map<number,Element>}
type Edit={row:number,col:number,after:string}
function writeSheet(p:Part,data:Element,rows:Map<number,SheetRow>,edits:Edit[]) {
  if(!edits.length) return
  const pending=new Map<number,string[]>()
  const prefix=data.q.slice(0,-data.tag.length)
  const rowList=[...rows]
  const dim=child(p.root,'dimension')
  const bounds=dim && range(dim.attrs.ref)
  for(const {row,col,after} of edits.sort((a,b)=>a.row-b.row||a.col-b.col)) {
    const r=rows.get(row), c=r?.cells.get(col), ref=letters(col)+row
    const pre=c?c.q.slice(0,-1):r?r.node.q.slice(0,-3):prefix
    const open=c?opening(p,c,'t','inlineStr'):'<'+pre+'c r="'+ref+'" t="inlineStr">'
    // Inline text cannot become a formula and cannot change another user's shared-string cell.
    const literal=escapeXml(after.replace(/_x[0-9a-f]{4}_/giu,s=>'_x005F_'+s.slice(1)))
    const xml=open+'<'+pre+'is><'+pre+'t xml:space="preserve">'+literal+'</'+pre+'t></'+pre+'is></'+pre+'c>'
    if(c) p.patches.push({start:c.start,end:c.end,value:xml})
    else if(r && r.node.open!==r.node.end) {
      const next=[...r.cells].find(([n])=>n>col)?.[1]??child(r.node,'extLst')
      const at=next?.start??r.node.close
      p.patches.push({start:at,end:at,value:xml})
    } else {
      if(!pending.has(row)) pending.set(row,[])
      pending.get(row)!.push(xml)
    }
    if(bounds) {
      bounds.a.col=Math.min(bounds.a.col,col)
      bounds.a.row=Math.min(bounds.a.row,row)
      bounds.b.col=Math.max(bounds.b.col,col)
      bounds.b.row=Math.max(bounds.b.row,row)
    }
  }
  if(dim && bounds) {
    const {a,b}=bounds
    const ref=letters(a.col)+a.row+':'+letters(b.col)+b.row
    if(dim.attrs.ref!==ref && dim.attrs.ref+':'+dim.attrs.ref!==ref)
      p.patches.push({start:dim.start,end:dim.open,value:opening(p,dim,'ref',ref).slice(0,-1)+(dim.open===dim.end?'/>':'>')})
  }
  const newRows:string[]=[]
  for(const [row,values] of pending) {
    const e=rows.get(row)?.node, tag=e?.q??prefix+'row'
    const open=e?p.xml.slice(e.start,e.open).replace(/\/>$/u,'>'):'<'+tag+' r="'+row+'">'
    const xml=open+values.join('')+'</'+tag+'>'
    if(data.open===data.end) newRows.push(xml)
    else {
      const at=e?.start??rowList.find(([n])=>n>row)?.[1].node.start??data.close
      p.patches.push({start:at,end:e?.end??at,value:xml})
    }
  }
  if(newRows.length) p.patches.push({start:data.start,end:data.end,
    value:p.xml.slice(data.start,data.open).replace(/\/>$/u,'>')+newRows.join('')+'</'+data.q+'>'})
}

export function sheets(pkg:Package,visit:Visit,requested?:Set<string>) {
  const book=part(pkg,'xl/workbook.xml'), list=child(book.root,'sheets')
  check(book.root.tag==='workbook' && list)
  const links=relationships(pkg,book.name), names=new Set<string>(), paths=new Set<string>()
  const shared=pkg.names.has('xl/sharedstrings.xml')
    ?children(part(pkg,'xl/sharedStrings.xml').root,'si').map(n=>decoded(rich(n))):[]
  const hidden=hiddenStyles(pkg)
  const all=children(list,'sheet')
  const visible=all.filter(e=>(e.attrs.state??'visible')==='visible').length || 1
  const maxCells=Math.min(8000,Math.floor(24000/visible))
  // Leave other visible sheets a fair share, even when the first one is very large.
  const maxChars=Math.floor(EXTRACTED_CHARS/visible)
  let partial=false, budget=1_000_000
  for(const sheet of all) {
    const name=sheet.attrs.name, path=links.get(sheet.attrs['r:id'])
    check(name && name.length<=31 && path && !names.has(name.toLowerCase()) && !paths.has(path.toLowerCase()))
    names.add(name.toLowerCase())
    paths.add(path.toLowerCase())
    if((sheet.attrs.state??'visible')!=='visible' || !/^xl\/worksheets\/[^/]+\.xml$/iu.test(path))continue
    const wanted=requested && [...requested].filter(id=>id.slice(0,id.lastIndexOf('!'))===name).map(id=>address(id.slice(name.length+1)))
    if(wanted && !wanted.length)continue
    const p=part(pkg,path), ws=p.root, data=child(ws,'sheetData'), protection=child(ws,'sheetProtection')
    check(ws.tag==='worksheet' && data)
    if(protection && !no(protection.attrs.sheet) || yes(child(ws,'sheetFormatPr')?.attrs.zeroHeight))continue
    const blocked=new Set<string>(), hiddenCols=new Set<number>(), hiddenRows=new Set<number>()
    const rows=new Map<number,SheetRow>()
    let maxRow=1,maxCol=1
    const block=(ref:string,merge=false)=>{
      const {a,b}=range(ref)
      budget-=(b.row-a.row+1)*(b.col-a.col+1)
      check(budget>=0,'表格保护范围过大，请缩小后再试。')
      for(let r=a.row;r<=b.row;r++) for(let c=a.col;c<=b.col;c++)
        if(!merge || r!==a.row || c!==a.col) blocked.add(letters(c)+r)
    }
    for(const group of children(ws,'cols')) for(const col of children(group,'col')) {
      if(yes(col.attrs.hidden) || Number(col.attrs.width)===0 || hidden.has(col.attrs.style)) {
        const min=Number(col.attrs.min),max=Number(col.attrs.max)
        check(Number.isInteger(min) && Number.isInteger(max) && min>=1 && min<=max && max<=16384)
        budget-=max-min+1
        check(budget>=0)
        for(let c=min;c<=max;c++)hiddenCols.add(c)
      }
    }
    for(const group of children(ws,'mergeCells'))for(const merge of children(group,'mergeCell'))block(merge.attrs.ref,true)
    let last=0
    for(const row of children(data,'row')) {
      const n=Number(row.attrs.r)
      check(Number.isInteger(n) && n>last && n<=1048576)
      last=n
      if(yes(row.attrs.hidden) || Number(row.attrs.ht)===0 || hidden.has(row.attrs.s))hiddenRows.add(n)
      const cells=new Map<number,Element>()
      rows.set(n,{node:row,cells})
      let prev=0
      for(const c of children(row,'c')) {
        const ref=c.attrs.r, pos=address(ref)
        check(pos.row===n && pos.col>prev)
        prev=pos.col
        cells.set(prev,c)
        maxCol=Math.max(maxCol,prev)
        const f=child(c,'f')
        if(f?.attrs.ref)block(f.attrs.ref)
        if(f || hidden.has(c.attrs.s) || c.attrs.cm || c.attrs.vm || c.children.some(e=>!['is','v'].includes(e.tag)))blocked.add(ref)
      }
      maxRow=n
    }
    const dim=child(ws,'dimension')
    if(dim) {
      const {b}=range(dim.attrs.ref)
      maxRow=Math.max(b.row,maxRow)
      maxCol=Math.max(b.col,maxCol)
    }
    const edits:Edit[]=[]
    const width=Math.min(64,maxCol,maxCells), height=Math.min(maxRow,Math.floor(maxCells/width))
    let size=0
    const labels=new Map<number,string>(), contexts=new Map<number,string>()
    const readable=(r:number,c:number)=>!hiddenRows.has(r) && !hiddenCols.has(c) && !blocked.has(letters(c)+r)
    const get=(r:number,c:number)=>{
      const node=rows.get(r)?.cells.get(c)
      return node && readable(r,c)?value(node,shared):''
    }
    for(let r=1;r<=Math.min(12,maxRow);r++) for(let c=1;c<=width;c++){
      const v=get(r,c).slice(0,128).trim()
      if(v && !labels.has(c) && v.length<=60)labels.set(c,v)
    }
    const add=(row:number,col:number)=>{
      if(!readable(row,col))return
      const ref=letters(col)+row, before=get(row,col)
      check(before.length<=32767,'表格文本超出单元格容量。')
      if(!contexts.has(row)) {
        const around:string[]=[]
        for(let c=1;c<=width && around.length<12;c++) {
          const text=get(row,c).slice(0,128).trim()
          if(text)around.push(letters(c)+row+' '+text.slice(0,72))
        }
        contexts.set(row,around.join(' ｜ ').slice(0,460))
      }
      const label=labels.get(col)??letters(col)+' 列', context=contexts.get(row)!
      if(!wanted && (size+=before.length+label.length+context.length)>maxChars) {
        partial=true
        return
      }
      visit({id:name+'!'+ref,location:name+' · '+ref,label,before,context},after=>edits.push({row,col,after}))
    }
    if(wanted) for(const {row,col} of wanted)add(row,col)
    else {
      for(let row=1;row<=height;row++)for(let col=1;col<=width;col++)add(row,col)
      // Never present a truncated worksheet as a complete search for a unique phrase.
      if(height<maxRow || width<maxCol)partial=true
    }
    writeSheet(p,data,rows,edits)
    commit(pkg,p)
  }
  return partial
}
