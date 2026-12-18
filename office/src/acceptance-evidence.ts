/** Identifies a supplied record, not its authenticity or the actual outcome. */
const missing=/^(?:[-—/]+|无|暂无|未知|不详|N\/A|TBD|无数据)$|待(?:测|验证|执行|核|定|确认|提供|补|验收)|未(?:测|实测|执行|开展|验证|验收|提供|记录|确认|核实|附)|尚无|暂无|(?:无|没有|缺少)(?:测试|实测|验证|验收)?记录/iu
export function acceptanceValue(value:string){
  return !!value.trim()&&!missing.test(value.trim())
}

// A version, year, page count, or unrelated file in a nearby clause is not a locator.
const testId=/(?:^|[^A-Z0-9])(?:TR|TC|UAT|TEST)[\s#：:./_-]*(?:[A-Z]+[-_])?\d+(?![A-Z0-9])/iu
const record=/(?:实测|测试|验收|验证|联调|回放|演示)(?:结果表|表|报告|记录|日志|凭证)|执行日志/u
const recordNumber=/^\s*(?:编号|ID|单号)?[\s#：:./_-]*(?:[A-Z]+[-_])?\d+(?![A-Z0-9]|\s*(?:份|个|条|次|项|种|人|版|页|月|年|日|%|％))/iu
const absent=/作废|失效|无效|缺失|不存在|未(?:验|编|填|写|生成|上传|出具|形成|完成|提交|留存|归档|找到|获取|进行|实施|运行|创建)|(?:尚|仍)?(?:无|没有|缺少)(?:实测|测试|验收|验证|联调)?(?:报告|凭证|记录|日志)|(?:报告|凭证|记录|日志)(?:为空|为零|未出|缺少)|(?:计划|拟)(?:执行|测试|开展|验证|补充)|(?:报告|凭证|记录|日志)[\s(共计:为]*(?:0|零)\s*(?:份|条|项|个)|(?:^|[^0-9])(?:0|零)\s*(?:份|条|项|个)(?:测试)?(?:记录|报告|凭证|日志)/u
const incomplete=/(?:未|没有|没)(?:能|获|实际|正式|真正|全部|能顺利)?(?:开始|启动|做|跑|测|验|执行|通过|完成|成功|进行|开展|达标|通过验证)|未曾|待(?:开始|运行|跑|做)|(?:尚|还)未|取消|撤回|暂停|暂缓|跳过|中断|中止|(?:测试|联调|实测|验证|执行|验收|运行|进行)中|(?:仅|只是|只有)(?:编号|计划|草稿)|未达(?:到|成)|不达标/u
const failed=/未通过|不通过|不合格|未达标|(?:测试|验收|验证|联调|执行)失败|(?:^|\s)(?:fail(?:ed)?|skipped|pending)(?:\s|$)/iu
export function testRecord(value:string){
  const text=value.normalize('NFKC').trim()
  if(!acceptanceValue(text)||absent.test(text)||failed.test(text)||incomplete.test(text))return false
  if(testId.test(text))return true
  if(!record.test(text))return false
  if(/《[^《》]+》/u.test(text)&&[...text.matchAll(/《([^《》]+)》/gu)].some(m=>record.test(m[1])))return true
  for(const part of text.split(/[，,；;。\n]/u)){
    const marker=record.exec(part)
    if(!marker)continue
    const rest=part.slice(marker.index+marker[0].length)
    if(recordNumber.test(rest)||/^\s*(?:见|编号|附件|地址|链接)?[\s:]*https?:\/\/[^\s/]+/iu.test(rest))return true
    if(/^(?:[-\s_().A-Z0-9一二三四五六七八九十第版修订终稿]*?)\.(?:pdf|xlsx?|log|csv|docx?|txt)\b/iu.test(rest))return true
  }
  return false
}

const conditional=/不应|不能|不得|未能|无法|不可|并非|不代表|不等于|避免|例如|反例|错误示例|目标(?:为|是|[:：])|预期(?:为|是|[:：])|假设|若|如果|仅当|是否|(?:未|未经|未曾|没有|拟|待|不|需|应|须)\s*$/u
const passed=/(?:合成演示|功能|流程|测试|联调|实测|验收|复核|验证|回放|链路|样例|用例)(?:均|全部|都)?(?:已经|已)?(?:验证通过|通过验证|已验证|已打通|已按设计打通|测试通过|实测通过)|(?:验收|测试|验证|联调|实测|用例)(?:均|全部|都)?(?:已经|已)?(?:通过|合格)|已通过(?:测试|验证|验收|联调|实测)/u
// Verdicts are often short fragments, e.g. “本项已通过” or “结果：通过”.
// Require a boundary after the verdict so “通过接口” and “已通过审批” stay prose.
const verdict=/(?:已经|已)?(?:均|全部|全都|都)?(?:通过(?:测试|验证|验收)?|合格|达标|已验证|验证成功|测试成功|符合预期|\bPASS(?:ED)?\b)(?=[（(，。；、！：:\s]|$)/iu
function assertsPass(part:string){
  // Strip only a zero count, then still check any independent verdict in this clause.
  part=part.normalize('NFKC')
    .replace(/(?<![0-9.一二三四五六七八九十百千万])(?:0|零|无一|没有一)\s*(?:项|条|个|例)(?:用例|测试|验收|验证)?\s*(?:已)?通过/gu,' ')
    .replace(/(?:验收|测试|验证|联调|实测|用例)?(?:已)?通过\s*(?:共计|共|计|为|[:：])?\s*(?:0|零)\s*(?:项|条|个|例)/gu,' ')
  const match=passed.exec(part)??verdict.exec(part)
  if(!match||conditional.test(part.slice(0,match.index)))return false
  return !/^(?:后|时|前|才|方可|率|数|条件|标准)/u.test(part.slice(match.index+match[0].length).trimStart())
}
export function supportedPass(value:string){
  const sentences=value.match(/[^。；;！!？?\n]+[？?]?/gu)??[]
  return !unsupportedTests(value).length&&sentences.some(s=>!/[？?]$/u.test(s)&&testRecord(s)&&s.split(/[，,]/u).some(p=>assertsPass(p.trim())))
}
export function unsupportedTests(value:string){
  return (value.match(/[^。；;！!？?\n]+[？?]?/gu)??[]).filter(sentence=>
    !/[？?]$/u.test(sentence)&&!testRecord(sentence)&&sentence.split(/[，,]/u).some(part=>assertsPass(part.trim())))
}
