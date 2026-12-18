import {quoteShares}from '../src/quote-share.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
const lines=['费用项目','金额（万元）','占总报价比例','备注','设备','3.00','20.0%','本地','服务','7.00','80.0%','订阅','合计','10.00','100%']
const read=a=>quoteShares([{content:a.map((cell,i)=>'[正文提取行 '+(i+1)+'] '+cell).join('\n')}])
test('a nominal 100 percent can mask an incorrect quotation basis',()=>{
 const issue=read(lines)[0]
 assert.match(issue,/设备原列20.0%.*30.00%/)
 assert.match(issue,/服务原列80.0%.*70.00%/)
 assert.deepEqual(read(lines.filter((_,i)=>i%4!==3)),[issue])
})
test('no comparison across missing rows, units, different bases or overlapping rounding intervals',()=>{
 for(const [index,value] of [[1,'金额'],[2,'费率'],[4,'服务'],[7,'不含税'],[8,'小计'],[5,'0'],[13,'11.00'],[14,'50%'],[9,'6-7']]){
  assert.deepEqual(read(lines.with(index,value)),[])
 }
 assert.deepEqual(read(lines.with(6,'30.04%').with(10,'69.96%')),[])
 assert.deepEqual(read(lines.slice(0,-1)),[])
})
import { normalizeQuotation } from '../src/quote-share.ts'
const tab=['费用项目\t金额（万元）\t占总报价比例\t备注','设备\t3.00\t20.0%\t本地','服务\t5.00\t55.0%\t订阅','运输\t2.00\t25.0%\t—','合计\t10.00\t100%\t']
const sample=()=>[{type:'table',title:'设备与服务占79.9%',columns:tab[0].split('\t'),rows:tab.slice(1).map(v=>v.split('\t'))}]
test('row boundaries survive conversion, and an unrelated table or caption cannot inherit a repair',()=>{
 const src=tab.join('\n')+'\n设备与服务合计占79.9%，金额8.00万元。'
 const a=sample()
 assert.equal(quoteShares([{content:src}]).length,1)
 assert.equal(normalizeQuotation(a,src,'经营汇报').length,2)
 assert.equal(a[0].rows[1][2],'50.00%');assert.equal(a[0].title,'设备与服务占约80.00%')
 assert.equal(a[0].columns[2],'占比（按金额复算）')
 assert.deepEqual(quoteShares([{content:src.replace('服务\t5.00','服务\t\t5.00')}]),[])
 const other=sample();other[0].title='其他项目占79.9%';other[0].rows[0][0]='产品'
 assert.deepEqual(normalizeQuotation(other,src,'情况'),[])
 assert.deepEqual(normalizeQuotation(sample(),src,'原文照录'),[])
 assert.deepEqual(normalizeQuotation(sample(),src+'\n'+src,'情况'),[])
})
