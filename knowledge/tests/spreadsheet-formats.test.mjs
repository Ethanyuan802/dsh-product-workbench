import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import X from 'xlsx-populate'
import { extract } from '../src/extract.ts'
import { KnowledgeStore } from '../src/store.ts'

test('11 retain displayed percentage and currency, raw number, format and cell location for search',async t=>{
  const wb=await X.fromBlankAsync()
  const sheet=wb.sheet(0).name('报价')
  sheet.cell('B1').value(.85).style('numberFormat','0%')
  sheet.cell('B2').value(.85)
  sheet.cell('C1').value(100).style('numberFormat','"$"0.00')
  sheet.cell('C2').value(100).style('numberFormat','"¥"0.00')
  sheet.cell('C3').value(1234.567).style('numberFormat','[$€-407]#,##0.00')
  sheet.cell('B4').value(.085).style('numberFormat','0.00%')
  const bytes=await wb.outputAsync()
  const result=await extract('.xlsx',bytes,new AbortController().signal)
  assert.equal(result.issue,null)
  assert.match(result.lines[0],/B1=85%（原值 0.85，格式 0%）.*C1=\$100\.00（原值 100，格式 "\$"0\.00，币种待核对）/)
  assert.match(result.lines[1],/B2=0\.85\tC2=¥100\.00（原值 100，格式 "¥"0\.00，币种待核对）/)
  assert.match(result.lines[2],/C3=€1,234\.57（原值 1234\.567/)
  assert.match(result.lines[3],/B4=8\.50%/)
  const dir=mkdtempSync(join(tmpdir(),'knowledge-formats-'))
  const db=new KnowledgeStore(dir,100,10)
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
  db.put('报价.xlsx',bytes,null,result)
  for(const [q,at] of [['85%',1],['$100.00',1],['¥100.00',2],['0.85',2]]){
    assert.ok(db.search(q,null,10).some(hit=>hit.startLine===at && hit.matchKind==='exact'),q)
  }
})
