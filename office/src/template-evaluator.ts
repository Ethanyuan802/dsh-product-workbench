import type { Sheet } from 'xlsx-populate'

type Value = string | number | boolean | null
type Table = { first:number; last:number; columns:Map<string,string> }
type Point = { row:number; col:number }
type Area = { start:Point; end:Point }
type Expr = Area | (()=>Value)

// Only supported spreadsheet errors can be inspected by ISERROR / ISNUMBER.
// Unsupported syntax, cycles and exhausted limits must propagate to the caller.
class FormulaError extends Error {}
function invalid():never { throw new Error('Unsupported template expression') }
function fault():never { throw new FormulaError() }
function point(address:string):Point {
  const m=/^\$?([A-Z]{1,2})\$?([1-9]\d{0,3})$/iu.exec(address)
  if(!m) return invalid()
  const col=[...m[1].toUpperCase()].reduce((n,c)=>26*n+c.charCodeAt(0)-64,0)
  const row=Number(m[2])
  if(row>4096||col>256)return invalid()
  return {row,col}
}
function area(start:Point,end:Point):Area {
  if(start.row>end.row||start.col>end.col||(end.col-start.col+1)*(end.row-start.row+1)>4096)return invalid()
  return {start,end}
}
function scalar(expr:Expr):Value { return typeof expr==='function'?expr():invalid() }
function range(expr:Expr):Area { return typeof expr==='object'?expr:invalid() }
function num(v:Value):number { return v===null?0:typeof v==='number'?v:invalid() }
function bool(v:Value):boolean { return typeof v==='string'?invalid():!!v }
function text(v:Value):string { return v===null?'':typeof v==='boolean'?(v?'TRUE':'FALSE'):String(v) }
function equal(a:Value,b:Value):boolean {
  if(a===null||b===null)return [null,0,'',false].includes(a??b)
  return typeof a==='string'&&typeof b==='string'?a.toLowerCase()===b.toLowerCase():a===b
}
function date(serial:number):string {
  if(!Number.isInteger(serial)||serial<1||serial>2958465)return invalid()
  if(serial===60)return '1900-02-29'
  return new Date(Date.UTC(1899,11,serial<60?31:30)+serial*86400000).toISOString().slice(0,10)
}
// Compensate for rounding across daily points, for example 30 rows of 0.1.
function total(numbers:number[]):number {
  let sum=0,correction=0
  for(const value of numbers){
    const next=sum+value
    correction+=Math.abs(sum)>=Math.abs(value)?(sum-next)+value:(value-next)+sum
    sum=next
  }
  return sum+correction
}
const precedence=new Map([['=',1],['<>',1],['<',1],['>',1],['<=',1],['>=',1],['&',2],['+',3],['-',3],['*',4],['/',4]])
const arities=new Map<string,number>([
  ['IF',3],['NOT',1],['ISNUMBER',1],['ISERROR',1],['INT',1],['ROUND',2],['ABS',1],
  ['COUNT',1],['COUNTA',1],['COUNTBLANK',1],['COUNTIF',2],['ROWS',1],['MIN',-1],['MAX',1],
  ['SUM',1],['AVERAGE',1],['SUBTOTAL',2],['INDEX',2],['MATCH',3],['TEXT',2],
  ['FIND',2],['SUBSTITUTE',3],['TRIM',1],['CLEAN',1],['LOWER',1],['AND',-1],['OR',-1],
])

/** One immutable sheet snapshot per edit. No formula cache is trusted on input. */
export function templateEvaluator(sheet:Sheet,table?:Table):(address:string)=>Value|undefined {
  const cache=new Map<number,Value>()
  const active=new Set<number>()
  let edge:Point|undefined
  try {
    const end=sheet.usedRange()?.endCell().address()
    if(end)edge=point(end)
  } catch { return ()=>undefined }
  let budget=8_000_000
  function spend(n=1){ if((budget-=n)<0)invalid() }
  function checked(v:Value):Value {
    if(typeof v==='number'&&!Number.isFinite(v))return invalid()
    if(typeof v==='string'){
      if(v.length>32767)return invalid()
      spend(1+Math.ceil(v.length/16))
    }
    return v
  }
  function read(p:Point):Value {
    spend()
    const key=p.row*256+p.col
    if(cache.has(key))return cache.get(key)!
    if(active.has(key)||active.size>=48)return invalid()
    active.add(key)
    try {
      // Avoid materializing cells outside the used area when reading blank references.
      if(edge&&(p.row>edge.row||p.col>edge.col))return null
      const cell=sheet.cell(p.row,p.col),formula=cell.formula()
      const raw=formula!==undefined?parse(formula):cell.value()??null
      if(raw!==null&&typeof raw!=='number'&&typeof raw!=='boolean'&&typeof raw!=='string')return invalid()
      const value=checked(raw)
      cache.set(key,value)
      return value
    } finally { active.delete(key) }
  }
  function values(r:Area,visible=false){
    const list:Value[]=[]
    for(let row=r.start.row;row<=r.end.row;row++){
      spend()
      if(visible&&sheet.row(row).hidden())continue
      for(let col=r.start.col;col<=r.end.col;col++){
        if(active.has(row*256+col))return invalid()
        if(visible&&edge&&row<=edge.row&&col<=edge.col&&/\bSUBTOTAL\s*\(/iu.test(sheet.cell(row,col).formula()??''))continue
        list.push(read({row,col}))
      }
    }
    return list
  }
  // A release sheet is immutable while evaluating. Build one bounded index
  // for its ID column only. Never cache a partial scan, errors or cycles.
  let taskIds:Map<string,{first:number,count:number}>|undefined
  function taskLookup(r:Area,target:Value){
    if(!table||typeof target!=='string'||!target||r.start.col!==1||r.end.col!==1||
       r.start.row!==table.first||r.end.row!==table.last||table.columns.get('任务编号')!=='A')return
    if(!taskIds){
      const map=new Map<string,{first:number,count:number}>()
      for(const [i,id] of values(r).entries()){
        if(typeof id!=='string')continue
        const key=id.toLowerCase(),old=map.get(key)
        if(old)old.count++
        else map.set(key,{first:i+1,count:1})
      }
      taskIds=map
    }
    return taskIds.get(target.toLowerCase())??{first:0,count:0}
  }
  function binary(op:string,a:Value,b:Value):Value {
    if(op==='&')return checked(text(a)+text(b))
    if(op==='='||op==='<>')return equal(a,b)===(op==='=')
    // Excel orders numbers before text and text before booleans. Do not
    // approximate locale-dependent text sorting or coerce text for arithmetic.
    const rank=(v:Value)=>typeof v==='boolean'?2:typeof v==='string'?1:0
    const mixed=rank(a)!==rank(b)&&a!==null&&b!==null&&['<','>','<=','>='].includes(op)
    const x=mixed?rank(a):num(a),y=mixed?rank(b):num(b)
    switch(op){
      case '<':return x<y
      case '<=':return x<=y
      case '>':return x>y
      case '>=':return x>=y
      case '+':return checked(x+y)
      case '-':return checked(x-y)
      case '*':return checked(x*y)
      case '/':return y===0?fault():checked(x/y)
      default:return invalid()
    }
  }
  function call(name:string,args:Expr[]):Value {
    spend()
    const arg=(i:number)=>scalar(args[i])
    if(name==='IF')return arg(bool(arg(0))?1:2)
    if(name==='AND'||name==='OR'){
      const tests=args.map(a=>bool(scalar(a)))
      return name==='AND'?tests.every(Boolean):tests.some(Boolean)
    }
    if(name==='ISERROR'||name==='ISNUMBER'){
      try { const v=arg(0); return name==='ISNUMBER'&&typeof v==='number' }
      catch(e){ if(e instanceof FormulaError)return name==='ISERROR'; throw e }
    }
    if(name==='MIN'&&args.length>1){
      const numbers=args.map(a=>scalar(a))
      if(!numbers.every((v):v is number=>typeof v==='number'))return invalid()
      return Math.min(...numbers)
    }
    if(name==='INDEX'||name==='MATCH'){
      const r=range(args[name==='INDEX'?0:1])
      if(r.start.col!==r.end.col)return invalid()
      if(name==='INDEX'){
        const pos=num(arg(1))
        if(!Number.isInteger(pos)||pos<1||pos>r.end.row-r.start.row+1)return invalid()
        return read({row:r.start.row+pos-1,col:r.start.col})
      }
      const target=arg(0)
      if(arg(2)!==0||typeof target==='string'&&/[?*~]/u.test(target))return invalid()
      const task=taskLookup(r,target)
      if(task)return task.first||fault()
      const index=values(r).findIndex(v=>v!==null&&equal(v,target))
      return index<0?fault():index+1
    }
    if(typeof args[0]==='object'||name==='SUBTOTAL'){
      const sub=name==='SUBTOTAL'
      const r=range(args[sub?1:0])
      if(name==='ROWS')return r.end.row-r.start.row+1
      const op=sub?new Map([[102,'COUNT'],[103,'COUNTA'],[105,'MIN'],[109,'SUM']]).get(num(arg(0))):name
      if(!op)return invalid()
      if(op==='COUNTIF'){
        const target=arg(1)
        if(target==='<0')return values(r).filter(v=>typeof v==='number'&&v<0).length
        if(typeof target==='string'&&/[?*~]|^[<>=]/u.test(target))return invalid()
        return taskLookup(r,target)?.count??values(r).filter(v=>equal(v,target)).length
      }
      const list=values(r,sub)
      if(op==='COUNTA')return list.filter(v=>v!==null).length
      if(op==='COUNTBLANK')return list.filter(v=>v===null||v==='').length
      const numbers=list.filter((v):v is number=>typeof v==='number')
      if(op==='COUNT')return numbers.length
      if(op==='MIN'||op==='MAX')return numbers.length?(op==='MIN'?Math.min(...numbers):Math.max(...numbers)):0
      const sum=total(numbers)
      if(op==='SUM')return checked(sum)
      if(op==='AVERAGE')return numbers.length?checked(sum/numbers.length):fault()
      return invalid()
    }
    const v=arg(0)
    switch(name){
      case 'NOT':return !bool(v)
      case 'ABS':return Math.abs(num(v))
      case 'INT':return Math.floor(num(v))
      case 'ROUND':{
        const n=num(v),digits=num(arg(1))
        if(!Number.isInteger(digits)||digits<0||digits>12)return invalid()
        const scale=10**digits
        return checked(Math.sign(n)*Math.round(Math.abs(n)*scale)/scale)
      }
      case 'TEXT':return arg(1)==='yyyy-mm-dd'?date(num(v)):invalid()
      case 'LOWER':return checked(text(v).toLowerCase())
      case 'CLEAN':return checked(text(v).replace(/[\x00-\x1f]/gu,''))
      case 'TRIM':return checked(text(v).replace(/ +/gu,' ').replace(/^ | $/gu,''))
      case 'FIND':{
        const haystack=text(arg(1))
        spend(haystack.length)
        const index=haystack.indexOf(text(v))
        return index<0?fault():index+1
      }
      case 'SUBSTITUTE':{
        const source=text(v),search=text(arg(1)),replace=text(arg(2))
        if(!search||source.length*Math.max(1,replace.length)>32767)return invalid()
        spend(source.length)
        return checked(source.replaceAll(search,()=>replace))
      }
      default:return invalid()
    }
  }
  function parse(formula:string):Value {
    if(typeof formula!=='string'||formula.length>8192)return invalid()
    spend(formula.length)
    const token=/\s*("(?:[^"]|"")*"|(?:_xlfn\.)?ISFORMULA|ReleasePlan\[[^\[\]\r\n]{1,100}\]|\$?[A-Z]{1,2}\$?[1-9]\d{0,3}|[A-Z]+|\d+(?:\.\d+)?|<>|<=|>=|[<>=+*/&():,-])/iy
    const input=formula.trim().replace(/^=/u,'')
    let offset=0,steps=0
    function next():string {
      if(offset===input.length)return ''
      if(++steps>4096)return invalid()
      token.lastIndex=offset
      const match=token.exec(input)
      if(!match)return invalid()
      offset=token.lastIndex
      return match[1]
    }
    let current=next()
    function take(want?:string){
      if(want!==undefined&&want!==current)return invalid()
      const t=current
      current=next()
      return t
    }
    function atom(depth:number):Expr {
      const t=take(),name=t.toUpperCase()
      if(t==='('){const expr=expression(depth+1);take(')');return expr}
      if(t==='-'||t==='+'){const expr=expression(depth+1,5);return ()=>num(scalar(expr))*(t==='-'?-1:1)}
      if(t.startsWith('"'))return ()=>t.slice(1,-1).replaceAll('""','"')
      if(/^\d/u.test(t))return ()=>checked(Number(t))
      if(name==='TRUE'||name==='FALSE')return ()=>name==='TRUE'
      // ISFORMULA inspects the referenced cell itself, without evaluating it.
      if(name==='ISFORMULA'||name==='_XLFN.ISFORMULA'){
        take('(')
        const p=point(take())
        take(')')
        return ()=>!!edge&&p.row<=edge.row&&p.col<=edge.col&&sheet.cell(p.row,p.col).formula()!==undefined
      }
      if(name.startsWith('RELEASEPLAN[')){
        const col=table?.columns.get(t.slice(12,-1))
        if(!table||!col)return invalid()
        return area(point(col+table.first),point(col+table.last))
      }
      if(/\d$/u.test(t)){
        const start=point(t)
        if(current!==':')return ()=>read(start)
        take(':')
        return area(start,point(take()))
      }
      const arity=arities.get(name)
      if(arity===undefined)return invalid()
      take('(')
      const args=[expression(depth+1)]
      while(current===','){take(',');args.push(expression(depth+1))}
      take(')')
      if(arity!==-1&&arity!==args.length||args.length>64)return invalid()
      return ()=>call(name,args)
    }
    function expression(depth:number,min=1):Expr {
      if(depth>48)return invalid()
      let left=atom(depth),ops=0
      while((precedence.get(current)??0)>=min){
        if(++ops>64)return invalid()
        const op=take(),a:Expr=left,b=expression(depth+1,precedence.get(op)!+1)
        left=()=>binary(op,scalar(a),scalar(b))
      }
      return left
    }
    const expressionTree=expression(0)
    if(current!=='')return invalid()
    return scalar(expressionTree)
  }
  return (address:string)=>{
    try { return read(point(address)) } catch { return undefined }
  }
}
