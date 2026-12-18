import test from 'node:test'
import assert from 'node:assert/strict'
import {scopeChecks,lostDocumentScope,timingProof,unverifiedRevision} from '../src/review-scope.ts'
const run=(src,find,replace)=>unverifiedRevision([{type:'pptx.replaceText',find,replace}],timingProof([{content:src}]))
test('No document conclusion does not establish no project conclusion',()=>{
 const source='使用说明没有提供性能测试结论'
 assert.ok(lostDocumentScope(source,'无性能测试结论'))
 assert.ok(run(source,source,'性能测试未完成'))
 assert.equal(run(source,source,'现有文档未列出性能测试结论'),undefined)
 assert.equal(run(source,'未开展测试','未完成测试'),undefined)
 assert.deepEqual(scopeChecks([{id:4,text:'性能测试未完成'}],[{content:source}])[0].对照文本号,[4])
 assert.deepEqual(scopeChecks([{id:2,text:'无测试结论'}],[{content:'测试未通过'}]),[])
})
test('Post-review edit must not assign an unscheduled target to an adjacent milestone',()=>{
 const source='Q3 交付样机。验证：通过率不低于82%。'
 const old='通过率不低于82%',next='第三季度验证：通过率不低于82%'
 assert.match(run(source,old,next),/季度/)
 assert.match(run('Q3定稿；Q4验证通过率82%',old,next),/季度/)
 assert.match(run('Q3验收通过率82%',old,next),/季度/)
 assert.match(run('Q3验证通过率81%',old,next),/季度/)
 assert.equal(run('Q3开展验证，通过率不低于82%',old,next),undefined)
 assert.equal(run(source,next,next+'。'),undefined)
 assert.equal(run(source,old,'第三季度交付原型'),undefined)
})
