import { changedScope } from './stage-evidence.ts'
import { protectReportFacts } from './editor-guard.ts'
import type { OfficeOperation } from './types.ts'

/** Guard only revisions of a file reviewed in this turn. Never interfere with a later user edit. */
export function revisionRisk(operations: OfficeOperation[]){
 const risks:string[]=[]
 for(const op of operations){
  if(op.type!=='pptx.replaceText')continue
  const before=op.find.trim(),after=op.replace.trim()
  if(!before||before===after)continue
  const compact=(s:string)=>s.normalize('NFKC').replace(/[\p{P}\s]/gu,'')
  const prev=compact(before),next=compact(after)
  if(prev===next)continue
  const factors=prev.match(/[\p{L}]{2,14}(?:成功率|准确率|覆盖率|失败率|达标率|占比|使用率|增长率|完成率|调用量|合格率)/gu)??[]
  const omitted=factors.some(w=>!next.includes(w)&&next.includes(w.slice(-2)))
  const condition=/(?:若需|如需|如果|当且仅当|同等配置|相同配置|同性能|同规格|广义|预计|拟于|仅限|至少|待部署|通过后|授权后|上线后|试用期|逐步|按需|尚待|取决于|不包含|适用于|样本|超限|上限|下限)/gu
  const risk=changedScope(before,after)||protectReportFacts(before,after)||(omitted?'指标名称或统计范围缩减':(prev.match(condition)??[]).some(w=>!next.includes(w))?'适用条件变化':undefined)
  if(risk)risks.push((op.slide?'第'+op.slide+'页':'替换文字')+'·'+risk)
 }
 return [...new Set(risks)].slice(0,5)
}
