import {createHash} from 'node:crypto'
import type {OfficeOperation} from './types.ts'

/** Protect the scope of missing evidence, not every negative statement. */
const gap=/(?:使用说明|文档|报告|资料|说明书|记录|材料|手册|清单|方案|台账|测试表|附件|数据源|现有信息)[^。！？；\n]{0,12}(?:没有|并未|未|未能|未见|不含)(?:列出|载明|给出|记载|提供|反映|披露|说明|涉及|记录|包含|显示|明确|提及|列示|覆盖)/u
const categorical=/(?:尚无|暂无|没有|并无|无|未开展|未实施|未完成|尚未通过|未通过|未提供|未进行|不具备|不存在|未部署|未上线|未支持|不支持)[^。！？；\n]{0,22}(?:测试|验收|审计|验证|结论|结果|评估|实施|部署|功能|能力|报告|资料|记录|认证|接口|依据|证据)|(?:测试|验收|验证|审计|评估|部署|实施)(?:尚未|未)(?:开展|完成|通过|进行)/u
export function lostDocumentScope(before:string,after:string){
 return gap.test(before)&&!gap.test(after)&&categorical.test(after)&&!/(?:据|从|查阅|现有|所附|公开).{0,10}(?:资料|说明|文档|报告|手册|记录)/u.test(after)
}
export function scopeChecks(targets:{id:number,text:string}[],evidence:{content:string}[]){
 const excerpts=evidence.flatMap(doc=>doc.content.split(/[。！？\n]/u)).filter(s=>s.length<=245&&gap.test(s)).slice(0,5)
 if(!excerpts.length)return []
 const ids=targets.filter(t=>categorical.test(t.text)&&!gap.test(t.text)).map(t=>t.id).slice(0,10)
 return ids.length?[{原件仅说明取证范围:excerpts,对照文本号:ids,核查:'只在同一事项上核对。若仅指文件未载明，保留文件名和未载明的范围，不推断业务未开展。'}]:[]
}
const quarter=/(?:Q([1-4])|第?([一二三四1-4])季度)/giu
const digest=(s:string)=>createHash('sha256').update(s).digest('hex')
/** A quarterly prototype does not assign an undated test in the next sentence to that quarter.
 * Bind a test to a period and a percentage within the same narrow clause. Only digests live
 * beyond review. Used only for additional edits to an already reviewed file in the same turn. */
function bindings(raw:string){
 const result=new Set<string>()
 const text=raw.normalize('NFKC').replace(/[ \t]/gu,'')
 for(const clause of text.split(/[。；;！？\n]/u)){
  const marks=[...clause.matchAll(quarter)]
  for(const [i,m] of marks.entries()){
   const q=m[1]??m[2]!
   const suffix=clause.slice(m.index!+m[0].length,marks[i+1]?.index).slice(0,110)
   const action=/^[：:,，、]?(?:期间|完成|组织|开展|进行|计划|拟|将|内|前|末|前完成){0,3}(验证|验收|测试|考核|达标)/u.exec(suffix)
   if(!action)continue
   for(const val of suffix.match(/\d+(?:\.\d+)?%/gu)??[])
    result.add(digest([Number(q)||'一二三四'.indexOf(q)+1,action[1],val].join('|')))
  }
 }
 return result
}
export function timingProof(evidence:{content:string}[]){
 return new Set(evidence.flatMap(doc=>[...bindings(doc.content)]))
}
export function unverifiedRevision(edits:OfficeOperation[],proof:Set<string>){
 for(const edit of edits){
  if(edit.type!=='pptx.replaceText')continue
  if(lostDocumentScope(edit.find,edit.replace))return '保留具体材料未载明的范围，不可直接断言业务没有结论。'
  const prior=bindings(edit.find)
  for(const k of bindings(edit.replace))if(!prior.has(k)&&!proof.has(k))return '原件未能直接核实新增的季度、验证动作与百分比的对应关系。保留指标原值，分开写明已明确的时间节点与验证要求。'
 }
}
