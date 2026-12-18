import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateDeckGenerationSpec } from '../src/presentation-schema.ts'
import { renderExcelWorkbookFromTemplate } from '../src/excel-generate.ts'
import X from 'xlsx-populate'

const option = (formula, result) => ({name:'集中使用',formula,result})
const other = {name:'连续使用',formula:'1 个实例 × 30 天 × 1 点',result:'30 点'}
const check = (first,second=other) => validateDeckGenerationSpec({
  slides:[{type:'alternatives',title:'使用方式',options:[first,second]}],
})

test('D05 D07: reject stale alternative point totals by option, including zero and totals over 30',()=>{
  for (const n of [0,20,31]){
    const formula=n+' 个实例 × 1 天 × 1 点'
    const good=check(option(formula,n+' 点'))
    assert.deepEqual(good.slides[0].options.map(o=>o.result),[n+' 点','30 点'])
    assert.throws(()=>check(option(formula,'30 点')), e=>e.message.includes('slides[0].options[0].result') && e.message.includes('应为 '+n+' 点'))
  }
  assert.throws(()=>check(option('20×1×1','20点'),{...other,formula:'1 × 20 × 1'}),/options\[1\]\.result.*20 点/)
  assert.throws(()=>check(option('２实例 x ３天 × ０.１２５点','0.6 点')),/应为 0.75 点/)
  assert.throws(()=>check(option('3 * 2 * 5.00 点','5')),/应为 30 点/)
})

test('D05: exact decimal points and non-comparable wording remain valid',()=>{
  for (const [formula,result] of [
    ['3 × 1 × 0.1','0.30 点'], ['１ × ３ × ０.１０点','０.３点'],
    ['20 × 1 × 1','折后 16 点'],['30实例×0.5天×1点','按规则待核'],
    ['30实例×0.5天×1点','30点'],['按存量折算','20点'],
    ['20 × 1 × 1','30 元'],['20×1×1','30'],['20×1×1点','约30点'],
  ])assert.doesNotThrow(()=>check(option(formula,result)))
})

const study = ids => renderExcelWorkbookFromTemplate({
  templateId:'pm-comparison-study-v1',
  fields:{scope:'样例',competitorA:'甲',competitorB:'乙',checkedDate:'2024-01-01',dataNote:'测试设定'},
  tables:{
    comparisonRows:[{dimension:'形态',criterion:'运行周期',descriptionA:'常驻',descriptionB:'按需'}],
    usageRows:[{mode:'集中'},{mode:'连续'}],
    questionRows:ids.map((id,i)=>({id,question:'确认事项'+(i+1),status:i?'已确认':'待确认'})),
    summaryRows:[],
  },
})

test('D10 D17: reject duplicate issue IDs within one workbook only, irrespective of status and width',async()=>{
  for(const duplicate of ['Q1','q1',' Ｑ１ ','Q 1']){
    await assert.rejects(study(['Q1',duplicate]),/questionRows\[1\]\.id.*questionRows\[0\]\.id.*重复.*第 6、7 行/)
  }
  for(const ids of [['Q1','Q10'],['Q1','Q2'],['OPS-1','FIN-1'],[]]){
    const {buffer}=await study(ids)
    const sheet=(await X.fromDataAsync(buffer)).sheet('待确认清单')
    if(ids.length)assert.deepEqual(sheet.range('A6:A7').value().flat(),ids)
    else assert.equal(sheet.cell('A6').value(),'暂无记录')
  }
})
