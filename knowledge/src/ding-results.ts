/** Display-only normalization. Never use a sender label or a rendered title as a locator. */
import { redact } from './ding-read.ts'

export function searchLabel(raw:string) {
  return redact(raw.slice(0,2000)
    .replace(/!?\[([^\]\n]{0,300})\]\([^\s)]*\)?/gu,'$1')
    .replace(/&amp;/giu,'&').replace(/&nbsp;/giu,' '))
    .replace(/\[(?:链接|邮箱|路径)?已省略\]/gu,' ')
    .replace(/(?:^|\s)(?:#{1,6}|>+|\*|-)\s+/gu,' ')
    .replace(/\*\*|~~|`+|__([^_]+)__/gu,'$1')
    .replace(/[\[\]]+\s*[()]?\s*$/gu,'')
    .replace(/^\s*\[(?:文件|链接|富文本|卡片|在线文档|钉钉文档)\]\s*/u,'')
    .replace(/^\s*\[+|\]+\s*$/gu,'')
    .replace(/\s+/gu,' ').trim()
}

export function senderLabel(m:Record<string,unknown>,id:string) {
  const sender=m.sender
  const person=sender && typeof sender==='object' ? sender as Record<string,unknown> : {}
  for(const raw of [sender,m.senderName,m.senderNick,person.name,person.nick,person.displayName]) {
    if(typeof raw!=='string'||raw.length>70||!raw.trim()||raw===id||
      /[\p{Cc}\p{Cf}@<>/\\]|\d{7,}|(?:file|user|sender|resource|message|ding|open)id|\.(?:docx?|pptx?|xlsx?|pdf)\b/iu.test(raw))continue
    const name=searchLabel(raw)
    if(name&&name!==id&&name.length<=50&&!name.includes('已省略'))return name
  }
  return ''
}

const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu,'')
const boilerplate=/(?:附件[一二三四五六七八九十\d]*|填写|填报|补充|通知|模板|报送|汇总|材料|工作表|表格|清单|工作|提交|年度|各位|相关|更新|修改|统计|信息|登记|需求|报告|文档|项目|研发|产品|部门|公司|集团|\d+年?月?日?)/gu
// A timestamp, file type or generic instruction cannot connect two messages.
// Match a distinctive phrase or multiple independent subject fragments instead.
export function sharedSubject(title:string,notice:string) {
  const parts=normalize(title.replace(/\.[^.]+$/u,'')).split(boilerplate)
  const body=normalize(notice)
  const found=new Set<string>()
  for(const part of parts){
    for(let i=0;i+1<part.length;i++){
      if(i+4<=part.length&&body.includes(part.slice(i,i+4)))return true
      const word=part.slice(i,i+2)
      if(!/^\p{Script=Han}{2}$/u.test(word)||!body.includes(word))continue
      found.add(word)
      if(found.size>=2)return true
      i++
    }
  }
  return false
}

// Normalize batch names before comparing. “二期” and “第2期” refer to one
// phase; a date alone is never used to prove a match.
function ordinal(raw:string) {
  if(/^\d+$/u.test(raw))return String(Number(raw))
  const digits='零一二三四五六七八九'
  const parts=raw.replace(/两/gu,'二').replace(/〇/gu,'零').split('十')
  if(parts.length===2)return String((parts[0]?digits.indexOf(parts[0]):1)*10+(parts[1]?digits.indexOf(parts[1]):0))
  return String(Number([...parts[0]].map(ch=>digits.indexOf(ch)).join('')))
}
export function incompatibleEditions(a:string,b:string) {
  const labels=(s:string)=>{
    const groups=new Map<string,Set<string>>()
    function add(key:string,value:string){
      const values=groups.get(key)??new Set<string>()
      values.add(value);groups.set(key,values)
    }
    const text=s.normalize('NFKC').toLowerCase()
    for(const [,num,unit] of text.matchAll(/(?:第\s*)?([一二两三四五六七八九十〇零\d]+)\s*(季度|期|批|轮|版)/gu))add(unit,ordinal(num))
    for(const [,year] of text.matchAll(/([一二三四五六七八九〇零\d]{4})年/gu))add('年',ordinal(year))
    for(const [,month] of text.matchAll(/([一二两三四五六七八九十〇零\d]+)月(?!\d)/gu))add('月',ordinal(month))
    for(const [,version] of text.matchAll(/(?:\bv|(?<![a-z])v|版本号?|ver(?:sion)?)\s*[:._-]?\s*(\d+(?:\.\d+)*)/gu))add('版本',version.replace(/(?:\.0)+$/u,''))
    return groups
  }
  const left=labels(a),right=labels(b)
  return [...left].some(([key,values])=>right.has(key)&&![...values].some(n=>right.get(key)!.has(n)))
}
