import test from 'node:test'
import assert from 'node:assert/strict'
import {revisionRisk} from '../src/revision-check.ts'
test('Recheck meaningful scope changes to a reviewed slide, ignore harmless formatting',()=>{
 const check=(find,replace)=>revisionRisk([{type:'pptx.replaceText',slide:4,find,replace}])
 assert.match(check('跟踪业务受理成功率','跟踪成功率')[0],/第4页·指标/)
 assert.equal(check('开通后按需使用','开通后使用').length,1)
 assert.equal(check('覆盖12个城市','覆盖21个城市').length,1)
 assert.equal(check('覆盖 12 个城市','覆盖12个城市。').length,0)
 assert.equal(check('提供统一入口','设置统一入口').length,0)
})
