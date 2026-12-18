import test from 'node:test'
import assert from 'node:assert/strict'
import {restoreHeadings} from '../src/weekly-heading.ts'
const source=['产品周报','一、示例甲产品','（一）本周进展','完成 Nova 1.0 联调','（二）下周计划','Nova 1.0 准备测试','二、示例乙产品','Beta 2.0 正在评审','三、其他事项','联系测试方'].map((s,i)=>'[正文提取行 '+i+'] '+s).join('\n')
const page=()=>({type:'table',title:'Nova 1.0 完成联调'})
const run=(slides,src=source,request='',check=()=>{})=>restoreHeadings(slides,src,request,check)
test('Use the first matching business heading once and preserve other pages',()=>{
 const slides=[{type:'cover',title:'Nova 1.0'},page(),page()]
 assert.equal(run(slides).length,1)
 assert.equal(slides[1].title,'示例甲产品 Nova 1.0 完成联调')
 assert.deepEqual(slides[2],page())
 assert.deepEqual(run(slides),[])
})
test('Reject ambiguous, partial, already named and verbatim cases',()=>{
 assert.deepEqual(run([page()],source+'\nNova 1.0'),[])
 assert.deepEqual(run([page()],source,'请保留原文'),[])
 assert.deepEqual(run([page(),{body:'示例甲产品'}]),[])
 assert.deepEqual(run([{...page(),title:'Nova 1.01 已完成'}]),[])
 assert.deepEqual(run([page()],source.replace('示例甲产品','本周进展')),[])
})
test('Use summary if title is full, preserve overflow on the same table when both are full',()=>{
 const t={type:'table',title:'Nova 1.0 完成第一轮业务验证，转入第二轮交付准备'}
 const s={type:'key-message',bullets:['Nova 1.0 联调完成']}
 run([s,t]);assert.equal(s.bullets[0],'示例甲产品 Nova 1.0 联调完成')
 const original=structuredClone(t)
 run([t],source,'',()=>{throw Error()});assert.deepEqual(t,original)
 run([t]);assert.equal(t.title,'示例甲产品 Nova 1.0 完成第一轮业务验证')
 assert.equal(t.note,'转入第二轮交付准备')
})
