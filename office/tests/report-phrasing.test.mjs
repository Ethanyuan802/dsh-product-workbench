import {test} from 'node:test'
import assert from 'node:assert/strict'
import {clarifyDirection,cleanSummary} from '../src/report-phrasing.ts'
test('distinguish the target from the subject using a matching statement',()=>{
 const t='按需推广分公司'
 assert.equal(clarifyDirection(t,'按需将能力推广至其他分公司。'),'按需推广至其他分公司')
 for(const s of ['按需推广产品','按需将能力推广至其他区域。','不得按需将能力推广至其他分公司。'])assert.equal(clarifyDirection(t,s),t)
})
test('only remove generic self-assessment when a substantive lead remains',()=>{
 const head='本周围绕设计、试用和改进推进，三条产品线均形成阶段性成果。'
 const body='甲产品上线，乙产品进入回归测试。'
 assert.equal(cleanSummary(head+body),body)
 assert.equal(cleanSummary(head),head)
})
