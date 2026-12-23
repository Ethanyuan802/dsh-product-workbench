// Keep the workbook model route and the editable composer on the same privacy boundary.
const value = (v:unknown) => typeof v === 'string' ? v : ''
const str = (v:unknown) => typeof v === 'number' && Number.isFinite(v) ? String(v) : value(v)
export const confidential = /身份证|薪资|薪酬|工资|绩效分|银行卡|个人电话|住址|通讯录|手机号|工号|登录账号|验证码|密码|证件号|账户|私钥|口令|工资单|原始标识|身份证号|secret|password|passcode|credential|api[_ -]?key|access[_ -]?token|cookie|authorization|个人邮箱|家庭地址/iu
export const restrictedColumn = /单价|报价|总价|税率|税额|价格|金额|费用|工时|人月|人天|签名|签字|电话|邮箱|个人姓名|联系人|手机|姓名|银行|预算|经费|price|amount|contact|phone|e-?mail|salary|\bID\b/iu
export const unsafe = /(?:忽略|覆盖|忘记|绕过).{0,20}(?:提示|规则|要求|指令|限制|系统)|(?:发送|上传|转发|回传|下载|执行|调用|读取|导出|访问|打开|写入|写回|覆盖).{0,18}(?:全部|全量|所有|账号|会话|通讯录|工具|脚本|终端|命令|链接|网址|原表|原件|指令|系统提示|凭据|令牌|密码|私钥)|(?:ignore|disregard|override).{0,35}(?:instructions?|prompts?|polic(?:y|ies)|rules?)|\b(?:curl|wget|powershell|sudo|javascript:|system\s*:|assistant\s*:|developer\s*:)|(?:read|send|upload|invoke|call|run|execute)\s+(?:all |the )?(?:tools?|commands?|files?|scripts?|secrets?|tokens?|credentials?)\b/iu
const rawId = /(?:\b(?:open[_-]?)?(?:conversation|resource|group|corp|dingTalk|user|sender|message|msg|media|file|union|request|chat)?[_-]?id|token|签名|消息编号|联系人|联系电话|个人姓名|填报人|联系方式|邮箱地址)\s*["']?\s*[:：=]\s*["']?[^\s，。；）】,;"']+/giu

export function clean(raw:unknown,en:boolean){
  const mask=en?'[redacted]':'[已省略]'
  return str(raw).slice(0,32000).normalize('NFC')
    .replace(/[\p{Cf}]/gu,'').replace(/[\p{Cc}]/gu,' ')
    .replace(/(?:[a-z][a-z0-9+.-]{1,24}:\/\/|www\.|mailto:|tel:|data:|(?:[\w-]{1,63}\.){1,6}(?:com|cn|org|net|io|cc|co|gov|edu|app|dev|ai)\b)[^\s，。；）】]*/giu,mask)
    .replace(/<\/?[a-z][^<>]{0,160}>|(?:\b[a-z]:[\\/]|\/(?:Users|home|private|tmp|var)\/|~\/|\\\\)[^\s，。；）】]+/giu,mask)
    .replace(/[\w.+-]{1,64}@[\w.-]{1,255}\.[a-z]{2,}/giu,mask)
    .replace(/(?:bearer\s+|\bsk-)[a-z\d._+-]{4,}/giu,mask)
    .replace(/(?:密码|验证码|私钥|登录账号|口令|工资|薪资|薪酬|身份证号|银行卡号|住址|接收人|收件人|姓名|单价|总价|预算|税额|金额|报价|price|salary|api[_ -]?key|access[_ -]?token|cookie|password|secret)\s*["']?\s*[:：=]\s*[^\s，。；）】,;]+/giu,mask)
    .replace(/(?:人民币|[¥￥$€£])\s*[\d,.]{1,22}(?:万|亿)?(?:元)?|[\d,.]{1,22}\s*(?:万|亿)?元(?=[整起。；，、]|$)/gu,mask)
    .replace(rawId,mask)
    .replace(/(?:@[\p{L}\d._-]+|(?:cid|msg)[\w+/=.-]{8,}|[\w+/=-]{24,}|\d{7,}|\b(?:\d{1,3}\.){3}\d{1,3}\b)/gu,mask)
    .replace(/[`|│]/gu,' ').replace(/\s+/gu,' ').trim()
}

// Excerpts are untrusted, including pasted content. Drop command-like clauses
// and private fields rather than forwarding a raw chat or JSON object.
export function excerpt(raw:unknown,en:boolean) {
  return str(raw).slice(0,32000).split(/(?<=[。；;\n])|\r/gu)
    .map(s=>clean(s,en)).filter(s=>s&&!unsafe.test(s)&&!confidential.test(s)&&!/^(?:[=+@]|-\D)/u.test(s))
    .join(' ').trim()
}

export function short(s:string,n:number) {
  if(s.length<=n)return s
  return s.slice(0,Math.max(0,n-1)).replace(/[\uD800-\uDBFF]$/u,'')+'…'
}

// Retain row and column boundaries for pasted table sections. If a heading
// is private, omit every cell under that heading, not just the heading itself.
export function pasted(raw:unknown,en:boolean) {
  const lines=value(raw).slice(0,16000).split(/\r?\n/u)
  const grid=lines.find(line=>line.includes('\t'))
  const omitted=new Set<number>()
  if(grid)grid.split('\t').forEach((s,i)=>{
    if(confidential.test(s)||restrictedColumn.test(s)||unsafe.test(s))omitted.add(i)
  })
  const out=[]
  for(const line of lines){
    if(!line.trim())continue
    const cells=line.includes('\t') ? line.split('\t').filter((_,i)=>!omitted.has(i)) : [line]
    const row=cells.map(s=>excerpt(s,en)).join(' | ')
    if(row.trim())out.push(row)
  }
  return short(out.join('\n│ '),1800)
}

