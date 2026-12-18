/** Use only a direction explicitly confirmed by the original sentence.
 * Do not guess whether a short noun names the product or its destination. */
export function clarifyDirection(value:string,source:string){
 if(!value.includes('推广')||/[「」“”]/u.test(value))return value
 return value.replace(/按需推广([\p{Script=Han}]{2,6})(?=$|[，。；、])/gu,(raw:string,place:string)=>{
  const statements=source.split(/[。！？；\n]/u).filter(s=>s.includes('推广至其他'+place))
  if(!statements.some(t=>t.includes('按需')&&t.includes('将')&&!/禁止|不得|不宜|不应|取消|暂不|暂停|未经|尚未|谨防|(?:不|未)推广/u.test(t)))return raw
  return '按需推广至其他'+place
 })
}
export function cleanSummary(value:string){
 const s=value.replace(/^(?:本周|本月|本期)?(?:围绕|聚焦)[\p{Script=Han}、]{2,26}推进，[两二三四五六七八九]条产品线均(?:取得|形成)阶段性成果。/u,'')
 return s.length>=12?s:value
}
