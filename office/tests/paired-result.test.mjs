import test from 'node:test'
import assert from 'node:assert/strict'
import {pairedResult} from '../src/paired-result.ts'
const rate='订单核算准确率达到98.5%',count='累计处理订单870笔'
const source='本月系统已投入运行，'+rate+'，'+count+'。核算准确率达到98.5%，抽检结果已归档。'
const t={id:1,field:'deck.slides.4.body',text:count+'。',max:50}
const match=(s=source,req='汇报',target=t)=>pairedResult([target],s,req)
test('Retain the exact operational result adjacent to an actual volume with second source mention',()=>{
 assert.deepEqual(match(),{id:1,text:count+'。'+rate+'。',quote:rate})
 assert.equal(match(source.replace(/98.5%/gu,'98.5 %')).quote,rate)
})
test('No transfer of proposals, disputed metrics, unrelated volumes, exclusions, or repeated results',()=>{
 for(const s of [source.split('。')[0],source.replace('已投入','计划投入'),source.replace('核算准确率达到98.5%，抽检','核算准确率达到98%，抽检'),source.replace(count,'累计处理销售订单870笔'),source.replace('本月系统','本月试点系统'),source.replaceAll('98.5%','115%'),source.replace(rate,'集团目标'+rate)])assert.equal(match(s),undefined)
 assert.equal(match(source,'不要放准确率'),undefined)
 for(const patch of [{field:'deck.slides.4.title'},{max:15},{text:count+'，'+rate},{text:'预计'+count},{text:'累计处理订单8700笔'}])assert.equal(match(source,'汇报',{...t,...patch}),undefined)
})

test('A full bullet can use its own page body without losing the reporting period or truncating facts',()=>{
 const b={...t,id:2,field:'deck.slides.3.bullets.0',text:'截至报告期末，'+count,max:19}
 const body={...t,field:'deck.slides.3.body',text:'首批业务已经上线。',max:60}
 const r=pairedResult([body,b],source,'汇报')
 assert.equal(r?.id,1)
 assert.equal(r?.text,body.text+rate+'。')
 for(const patch of [{max:10},{field:'deck.slides.2.body'},{text:'下月计划启动下一批次。'},{text:'“按约定开展首批试运行。”'}])assert.equal(pairedResult([{...body,...patch},b],source,'汇报'),undefined)
})
