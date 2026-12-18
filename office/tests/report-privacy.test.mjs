import test from 'node:test'
import assert from 'node:assert/strict'
import {personalCause,omitPersonalCauses,privateReportText} from '../src/report-privacy.ts'
test('Work reports describe the operational impact without revealing a personal reason',()=>{
 for(const text of ['同事身体原因造成项目延期','因负责人健康状况影响交接','主责人因病休假','因个\u200b人身体不适，后续工作延迟'])assert.ok(personalCause(text))
 assert.ok(privateReportText({deck:{slides:[{rows:[['项目负责人','身体不适']]}]}}))
 assert.ok(privateReportText({fields:{finding:'负责人因病暂时离岗'}}))
 assert.equal(omitPersonalCauses('项目按计划推进。负责人因病离岗。拟安排交接。'),'项目按计划推进。〔已略去涉及个人的原因，不作引用〕。拟安排交接。')
})
test('Do not mistake operational checks or aggregate services for personal disclosures',()=>{
 assert.equal(privateReportText({deck:{slides:[{title:'员工健康管理服务',body:'企业可开展员工健康状况调查。系统健康检查已通过。'}]}}),false)
 assert.equal(privateReportText({sourceFiles:['同事因病休假.docx'],title:'工作交接进展'}),false)
 assert.equal(personalCause('项目交接尚未完成，预计延期。'),false)
})
