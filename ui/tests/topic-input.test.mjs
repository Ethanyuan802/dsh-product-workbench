import {test} from 'node:test'
import assert from 'node:assert/strict'
import {zh,en,entries} from '../locales.js'
import {prepareTaskPrompt} from '../workflows.js'
import {apply as task} from '../../presets/task.js'
import {apply as material} from '../../presets/material.js'
import {readFile} from 'node:fs/promises'

test('default scope keeps a short topic verbatim and explicit file choices stay visible',()=>{
  for(const words of [zh,en]){
    const t=k=>words[k]
    for(const draft of ['会议预约','库存盘点','Product design','']){
      assert.equal(prepareTaskPrompt(t,{scope:'input',draft,files:[{path:'prior.docx'}]}),draft)
      assert.ok(prepareTaskPrompt(t,{scope:'files',draft,files:[{path:'prior.docx'}]}).includes('prior.docx'))
      assert.ok(prepareTaskPrompt(t,{scope:'project',draft}).includes(t('scope.projectText')))
    }
  }
})
test('every preset carries the input-only default without inserting it in the composer',async()=>{
  for(const {id} of entries){
    let current
    const ctx={systemPrompt:{section:entry=>{current=entry.text({})}}}
    if(id.startsWith('task-'))task(ctx,{taskId:id})
    else material(ctx,{materialId:id})
    assert.match(current,/默认只用本次输入/)
    assert.match(current,/主题/)
  }
  const markup=await readFile(new URL('../tasks.jsx',import.meta.url),'utf8')
  const starters=markup.slice(markup.indexOf('function Suggestions'),markup.indexOf('export function Compose'))
  assert.match(starters, /role="switch" aria-checked=\{guided\}/)
  assert.doesNotMatch(starters, /title=|aria-describedby|role="status"|task\.(?:guideHelp|guiding|syncing)/)
  assert.equal(starters.match(/<button /g)?.length,2)
  assert.doesNotMatch(starters,/\bid\s*===|\bid\s*==|\.includes\(/)
})
