import { createHash } from 'node:crypto'
import type { OfficeOperation } from './types.ts'

const tidy=(text:string)=>text.normalize('NFKC').replace(/\s+/gu,'')
const clauses=(text:string)=>text.split(/[。！？!?；;\r\n]/u).map(tidy)
const pattern=/(准确度|准确率|通过率|召回率|识别率|成功率|合格率|可用率|命中率|达标率|覆盖率)(?:超过|达到|约为|约|高于|低于|不低于|至少|为|达)?(\d{1,3}(?:[.]\d+)?)%/gu
const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
const uncertain=/预测|预计|计划|待核|争议|有误|示意|例如|举例|目标|假设|力争|尚未|未达|测算|建议|基准线|考核|预计|要求达到/u
/** Retain digests only. Do not treat one-off values, conflicting figures,
 * targets or business allocation ratios as corroborated operational results. */
export function metricKeys(source:string,request:string){
 if(/省略|不含|不要|删|排除|不放|不写|不列|不报|不展示|仅看|隐去|隐藏|不提|去掉|不要披露|涉密|口径有误|修正|更正|纠正/u.test(request))return []
 const hits=new Map<string,string[]>()
 for(const part of clauses(source))for(const m of part.matchAll(pattern)){
  const bucket=hits.get(m[1]!)??[]
  bucket.push(uncertain.test(part.slice(0,m.index))||Number(m[2])>100?'':m[0])
  hits.set(m[1]!,bucket)
 }
 return [...hits.values()].filter(a=>a.length>=2&&a[0]&&new Set(a).size===1).map(a=>hash(a[0]!))
}

type Position={location:string,slide?:number,text:string}
/** Check against the whole visible report before a batch of replacements.
 * A repeated claim may be condensed or moved. Do not rely on the edit rationale. */
export function losesMetric(keys:string[],positions:Position[],edits:OfficeOperation[]){
 if(!keys.length)return false
 const body=positions.filter(p=>p.location.includes('·正文'))
 const metrics=(lines:string[])=>new Set(lines.flatMap(t=>[...tidy(t).matchAll(pattern)].map(m=>hash(m[0]))))
 const before=metrics(body.map(p=>p.text))
 const replacements=edits.filter(e=>e.type==='pptx.replaceText')
 const after=metrics(body.map(p=>{
  let text=p.text
  for(const op of replacements)if(op.slide===undefined||op.slide===p.slide)text=text.replaceAll(op.find,()=>op.replace)
  return text
 }))
 return keys.some(k=>before.has(k)&&!after.has(k))
}
