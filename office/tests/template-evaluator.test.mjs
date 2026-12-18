import test from 'node:test'
import assert from 'node:assert/strict'
import X from 'xlsx-populate'
import { templateEvaluator } from '../src/template-evaluator.ts'
import { writeReview } from '../src/excel-release.ts'

const blank=async()=> (await X.fromBlankAsync()).sheet(0)
const formulas=(sheet,map)=>{for(const [address,expr] of Object.entries(map))sheet.cell(address).formula(expr)}

test('edited points: decimal sum, first maximum, blanks, zero, overrides and lazy IF',async()=>{
  const s=await blank()
  for(let day=1;day<=30;day++)s.cell('C'+(day+17)).value(0.1)
  formulas(s,{
    C48:'IF(OR(COUNT(C18:C47)<>30,MIN(C18:C47)<0),"待确认",SUM(C18:C47))',F6:'C48',
    B13:'"第 "&MATCH(MAX(C18:C47),C18:C47,0)&" 天，"&MAX(C18:C47)&" 点"',
    D1:'IF(1=1,ROUND(-1.25,1),1/0)', D2:'IF(FALSE,D2,"")',
    D3:'COUNTBLANK(D2:D2)',D4:'COUNTA(D2:D2)',D5:'IF(1+2*3=7,"正确","错误")',
    D6:'IF($A$5="","空白","有值")',D7:'ABS(INT(-1.1))',D8:'COUNTIF(C18:C47,"<0")'
  })
  const run=templateEvaluator(s)
  assert.deepEqual(['C48','F6','B13','D1','D2','D3','D4','D5','D6','D7','D8','A5'].map(run),
    [3,3,'第 1 天，0.1 点',-1.3,'',1,1,'正确','空白',2,0,null])
  s.cell('C27').value(2)
  assert.equal(templateEvaluator(s)('B13'),'第 10 天，2 点')
  s.cell('C27').value(null)
  assert.equal(templateEvaluator(s)('C48'),'待确认')
  s.cell('C27').value(0)
  assert.ok(Math.abs(templateEvaluator(s)('C48')-2.9)<1e-12)
})

test('latest plan formulas: evidence markers, schedule, dependency, filtered rows and missing IDs',async()=>{
  const s=await blank()
  const columns=new Map(Object.entries({任务编号:'A',计划开始:'F',计划结束:'G',执行状态:'H',预计人日:'I',证据核查:'P',日期与人日检查:'Q'}))
  const rows=[4,1,0].map((estimatedDays,i)=>({
    requirementId:'R'+(i+1),startDate:46357+i,endDate:46359+i,status:'已完成',estimatedDays,
    evidence:[' 原件 K1 ','待　补！','原件 K3'][i],verificationRecord:i?'未验证':'验收附件 1',
    predecessorId:i?'R'+i:null,planningCategory:'本版交付',approvalStatus:'已批准',
  }))
  for(const [i,row] of rows.entries()){
    for(const [col,key] of Object.entries({A:'requirementId',F:'startDate',G:'endDate',H:'status',I:'estimatedDays',K:'evidence',L:'planningCategory',M:'approvalStatus',N:'predecessorId',O:'verificationRecord'}))
      s.cell(col+(5+i)).value(row[key])
  }
  writeReview(s,rows,true,[])
  const calc=(...addresses)=>addresses.map(templateEvaluator(s,{columns,first:5,last:7}))
  assert.deepEqual(calc('D2','H2','J2','P5','P6','P7','Q5','R6','S5','M8'),[
    '2026-12-01 至 2026-12-05','当前筛选 3 条','可见人日 5','已填记录','待补证','待核验','正常','前置冲突','已承诺','已填记录 1 条'])
  s.cell('A5').value(null)
  assert.deepEqual(calc('A8','H2','J2','Q5','R6'),['全表 3 条（缺任务编号）','当前筛选 3 条（缺任务编号）','可见人日 5','缺任务编号','待核实'])
  s.row(5).hidden(true);s.row(6).hidden(true)
  assert.deepEqual(calc('H2','J2','I8'),['当前筛选 1 条','可见人日 0',5])
  s.row(7).hidden(true)
  assert.deepEqual(calc('H2','J2'),['当前筛选 0 条','可见人日 无记录'])
  s.cell('P6').value(null)
  assert.deepEqual(calc('H2','J2'),['当前筛选 待核行数','可见人日 待核行数'])
  s.cell('I7').value('未知')
  assert.equal(calc('Q7')[0],'人日异常')
})

test('unsupported references, oversize substitutions and cycles never fabricate a cache',async()=>{
  const s=await blank()
  s.cell('A1').value('a'.repeat(20000))
  formulas(s,{
    B1:'B2',B2:'B1',B3:'IF(ISERROR(B1),0,1)',B4:'WEBSERVICE("https://example.org")',
    B5:'Sheet2!A1',B6:"'[external.xlsx]Sheet1'!A1",B7:'OtherTable[任务编号]',B8:'SUM(A1:A999999)',
    B9:'SUBSTITUTE(A1,"a","aaaa")',B10:'A1&A1',B11:'('.repeat(60)+'1'+')'.repeat(60),
    B12:'1/0',B13:'ISERROR(UNKNOWN(A1))',B14:'COUNTIF(A1:A2,"*")',B15:'SUBTOTAL(103,B15:B15)',
    B16:'ISERROR(FIND("x","abc"))',B17:'ISNUMBER(FIND("x","abc"))',B18:'SUBSTITUTE("aaa","a","$&")'
  })
  const run=templateEvaluator(s)
  for(let i=1;i<=15;i++)assert.equal(run('B'+i),undefined,'B'+i)
  assert.deepEqual(['B16','B17','B18'].map(run),[true,false,'$&$&$&'])
  assert.equal(run('XFD1048576'),undefined)
})
