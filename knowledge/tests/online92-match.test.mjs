import test from 'node:test'
import assert from 'node:assert/strict'
import { isLiteralEdit, matchEdits, resolveEditTab } from '../src/ding-match.ts'
import { KnowledgeError } from '../src/errors.ts'

const cells=['进展','联调中','已提交'].map((before,i)=>({
  id:'年度申报!B'+(i+1),location:'年度申报 · B'+(i+1),label:'进展',before,context:'A'+(i+1)+' 项目'+i,
}))
const run=(instruction,targets=cells,generate=async()=>assert.fail('Unexpected model call'))=>
  matchEdits({kind:'excel',instruction,targets,notice:'',extraText:'',english:false,references:[]},generate)

test('Local and online sheets use complete names, ordinals and manual choices consistently',()=>{
  const tabs=['参考','年度申报']
  for(const text of ['把年度申报!B2改为完成','在年度申报中，把B2改为完成',
    '把第二个工作表中的B2改为完成','在第２张表的B2改为完成','把“年度申报”页签的B2改为完成',
    '在第二子表（年度申报）中，把B2改为完成']){
    const r=resolveEditTab(tabs,text)
    assert.equal(r.tab,1,text)
    assert.match(r.instruction,/^(?:把)?B2改为完成$/u,text)
  }
  assert.equal(resolveEditTab(tabs,'第十二张表中把B2改为完成').tab,undefined)
  assert.equal(resolveEditTab(Array.from({length:20},(_,i)=>'页'+i),'第十二张表中把B2改为完成').tab,11)
  assert.equal(resolveEditTab(['单页'],'把B2改为完成').tab,0)
  assert.equal(resolveEditTab(tabs,'把B2改为年度申报').tab,undefined)
  assert.equal(resolveEditTab(tabs,'把“年度申报”改为“完成”').tab,undefined)
  assert.equal(resolveEditTab(tabs,'把B2改为年度申报',0).tab,0)
  for(const text of ['在第一个子表（年度申报）中，把B2改为完成','按照!B2改为完成','把第三个表B2改为完成',
    '在年度申报里把B2改为完成','把其他页签的B2改为完成','把工作表“无此名称”中的B2改为完成']){
    assert.ok(resolveEditTab(tabs,text,0).reason,text)
  }
})

test('A bare field name cannot overwrite the column heading, but explicit row and address edits work',async()=>{
  const ambiguous=await run('把进展改为待评审')
  assert.deepEqual(ambiguous.changes,[])
  assert.equal(ambiguous.unresolved.length,1)
  for(const text of ['把第2行进展改为待评审','把B2改为待评审','把项目1的进展改为待评审',
    resolveEditTab(['参考','年度申报'],'将年度申报表第2行进展改为待评审').instruction]){
    assert.deepEqual((await run(text)).changes,[{id:'年度申报!B2',after:'待评审'}],text)
  }
  for(const text of ['把B1改为状态','把“进展”改为“状态”']){
    assert.deepEqual((await run(text)).changes,[{id:'年度申报!B1',after:'状态'}],text)
  }
})

test('Only literal edits can skip materials and the model; drafting errors give a recovery action',async()=>{
  for(const text of ['把B2改为已完成','将“甲”改成“乙”；把“丙”替换为“丁”','把B2填入“联调中”',
    '在第二个子表中，把测试编号 PM-01 的进展改为已完成','Replace "old" with "new"']){
    assert.equal(isLiteralEdit(text),true,text)
  }
  for(const text of ['','根据材料填写本周进展','把B2改写为更简洁的表述','把B2改为已完成；请润色B3']){
    assert.equal(isLiteralEdit(text),false,text)
  }
  const mixed=await run('把B2改为完结；润色B3',cells,async()=>{throw new KnowledgeError('FLASH_REQUIRED','private')})
  assert.deepEqual(mixed.changes,[{id:'年度申报!B2',after:'完结'}])
  assert.match(mixed.unresolved[0],/DeepSeek Flash/u)
  assert.doesNotMatch(mixed.unresolved[0],/private/u)
})

test('Business row keys are exact, even if a different row mentions the requested key',async()=>{
  const targets=[{id:'a',location:'事项 · PM-011 · 进展',before:'另见 PM-011',label:'进展',context:'编号＝PM-011，说明＝PM-01'}]
  for(const instruction of ['把 PM-01 的进展改为已完成','把 PM-01 的进展从另见 PM-011 改为已完成']){
    const r=await matchEdits({instruction,kind:'online',targets,notice:'',extraText:'',english:false,references:[]},
      async()=>assert.fail('Unexpected model call'))
    assert.deepEqual(r.changes,[])
    assert.equal(r.unresolved.length,1)
  }
})
