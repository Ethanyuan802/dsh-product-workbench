import test from 'node:test'
import assert from 'node:assert/strict'
import {reviewContent} from '../src/quality.ts'
import {presetScope} from '../../presets/guided-intake.js'
test('review flags a single topic and a comparison with no scope without refusing a short brief',()=>{
 const issues=reviewContent('template',{slots:[{title:'设备接入选择'},{current_definition:'同行均可用'}]})
 assert.match(issues.join(' '),/实质主题/)
 assert.match(issues.join(' '),/可比条件/)
})
test('public research in task presets protects nonpublic inputs and checks the fetched document',()=>{
 for (const s of ['web_fetch','web_search','禁止联网','验证页','内部数字','不读取项目文件'])assert.ok(presetScope.includes(s))
})
test('PRD checks distinguish evidence and recovery from a generic heading',()=>{
 const notes=reviewContent('document',{title:'产品需求评审',blocks:Array(4).fill({type:'paragraph',text:'需要处理文档'})})
 assert.match(notes.join(' '),/异常分支/)
 assert.match(notes.join(' '),/预期结果/)
})

test('opposite directions are reviewed separately',()=>{
 const doc=text=>reviewContent('document',{title:'试用指标',blocks:[{type:'paragraph',text}]}).join('')
 assert.match(doc('成功率和耗时不低于同口径基线'),/方向相反/)
 assert.doesNotMatch(doc('成功率不低于基线，耗时不高于基线'),/方向相反/)
})
test('sparse inputs are not padded or treated as commitments',async()=>{
 const fs=await import('node:fs/promises')
 const doc=id=>fs.readFile(new URL('../../presets/skills/product-pm-'+id+'/SKILL.md',import.meta.url),'utf8')
 assert.match(await doc('weekly'),/不列待确认清单/)
 assert.match(await doc('roadmap'),/没有日期不等于不适用/)
 assert.match(await doc('requirements'),/不能成为必测的前置/)
 assert.match(await doc('competition'),/同数据试配方法/)
})
