import assert from 'node:assert/strict'
import test from 'node:test'
import { isFillPlaceholder } from '../src/fill-placeholders.ts'

test('Recognizes only whole-cell X markers and explicit Chinese entry prompts', () => {
  for (const value of [
    'XXX', 'XXXXX', 'xX', 'xx', 'Ｘｘ', '  XｘＸ\n', '\t待填　', '待填写', '请填写',
    '待填报', '请填报', '待补充', '请补充', '请输入',
  ]) assert.equal(isFillPlaceholder(value), true, JSON.stringify(value))
})

test('Preserves real text, model names, selections and business statuses', () => {
  for (const value of [
    'X', 'ｘ', 'X X', 'X\nX', '××', 'XX项目服务清单', '型号 XXX', 'XXX-01', 'X86',
    'XXL', 'DXx', 'XPS 13', 'xx@example.com', 'XXX\n已填写', '请填写工时', '待补充材料',
    '待确认', '待定', '无', '暂无', '不适用', 'N/A', '—', '-', '/', '***', '=“XXX”',
  ]) assert.equal(isFillPlaceholder(value), false, JSON.stringify(value))
})

test('Keeps blanks distinct and never classifies numbers, money or formulas as markers', () => {
  for (const value of [
    '', ' 　\n', '0', '0.00', '4.25', '6%', '0元', '￥0.00', '¥1,000', '$0', 'XXX元',
    '￥XXX', 'CNY XX', '=F12*G12', '="XXX"', 0, 4.25, false, null, undefined,
  ]) assert.equal(isFillPlaceholder(value), false, String(value))
})
