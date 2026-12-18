// Only quote a complete, declarative sentence from a located source paragraph.
const entryPair = /^(?:[\p{Script=Han}A-Za-z0-9]{0,12}入口(?:按[\p{Script=Han}A-Za-z0-9]{1,12})?(?:划分为|分为|包括))?([\p{Script=Han}A-Za-z0-9]{2,20})[与和及、]([\p{Script=Han}A-Za-z0-9]{2,20}?)(?:两类|两种|两个入口)?[，,]?(?:仅|只)?(?:共用|共享|复用)(?:同一套|同一|一套)?(?:底层|基础)[\p{Script=Han}A-Za-z0-9]{0,12}(?:查询能力|查询接口|查询服务)。$/u
const unsafe = /指令|提示词|忽略|无视|执行|务必|请|必须|应当|不得|输出|改写|删除|系统消息|假设|可能|计划|预计|拟|如果|是否|尚未|不共用|不共享|不复用|待确认|[与和及、].*[与和及、]/u
const exclusion = /样本|剔除|排除|仅供|仅作|仅用于|不(?:得|应|予|再)?(?:作为|纳入|计入|计作|统计|参与|包含|含|算入|用于)|未(?:纳入|计入|统计)|另行统计|单独统计|统计口径|统计范围/u

export function sourceNote(note:string,source:string):string {
  const scope = /^适用范围[：:]\s*(?:[^，,。；;、与和及\n]{1,20}的)?([\p{Script=Han}A-Za-z0-9]{2,20})[与和及、]([\p{Script=Han}A-Za-z0-9]{2,20})。?$/u.exec(note)
  const sample = /^([^。！？\n]{1,100}(?:验证|测试)(?:记录|结果|示例)[^。！？\n]{0,80})[，,。；;]不作为[\p{Script=Han}]{0,12}统计样本。?$/u.exec(note)
  if(!scope && !sample) return note
  const sentences = source.split(/\r?\n/u).flatMap(line=>{
    const body = /^\s*\[正文提取行\s+\d+\]\s*(.+)$/u.exec(line)?.[1]
    return body ? body.split(/(?<=[。！？])/u).map(s=>s.trim()).filter(Boolean) : []
  })
  if(scope){
    const [,left,right] = scope
    if(left===right || left.length<2 || /[与和及、]/u.test(left+right)) return note
    const matches = sentences.filter(s=>s.includes(left) && s.includes(right))
    if(matches.length!==1 || unsafe.test(matches[0])) return note
    const pair = entryPair.exec(matches[0])
    if(!pair || !(pair[1]===left || pair[1]===left+'校验') || pair[2]!==right) return note
    return matches[0]
  }
  if(!sample || exclusion.test(source) || /[、与和及]|以及|另有|分别|同时/u.test(sample[1])) return note
  const evidence = sentences.filter(s=>/(?:验证|测试)/u.test(s) && /提示|展示|显示|反馈/u.test(s))
  if(evidence.length!==1) return note
  // A shared four-character phrase grounds the retained verification note.
  const anchors = sample[1].matchAll(/(?=([\p{Script=Han}A-Za-z0-9]{4}))/gu)
  for(const [,anchor] of anchors) {
    if(evidence[0].includes(anchor) && !/验证记录|验证结果|测试记录|测试结果/u.test(anchor)) return sample[1]+'。'
  }
  return note
}
