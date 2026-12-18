// Evaluation-only. This file is excluded from the distributed plugin.
// The UI also offers an optional general report. It never counts as one of these eight.
export const cases = [
  ['task-requirements','需求分析','product-pm-requirements','docx',[],[
    '客户原话与业务影响','首版范围、优先级和舍弃理由','正常流程、异常处理和权限','可复现的验收条件与需求对应']],
  ['task-competition','竞品研究','product-pm-competition','xlsx',['pm-competitor-matrix-v1','pm-operator-competitor-matrix-v2'],[
    '客户任务和选择依据、同场景版本与前提','逐方原文、适用限制和核验日期','关键操作、成本和失败恢复的差异','我方取舍及验证办法']],
  ['task-roadmap','版本路线图','product-pm-roadmap','xlsx',['pm-release-plan-v1'],[
    '现状、本版用户成果与排序理由','本版承诺、候选和暂缓项','依赖、投入和冲突取舍','里程碑、准入条件与延期影响']],
  ['task-weekly','生成周报','product-pm-weekly','docx',[],[
    '报告周期和本人职责','本人新增工作、业务影响及同文可复制正文','进展、阻碍和协同要求','下周工作与本周事项衔接']],
  ['material-product-delivery-plan','产品落地实施方案','product-pm-product-delivery-plan','pptx',['product-delivery-plan'],[
    '项目背景、前期进展、客户任务和试点目标','部署条件、实施步骤与责任分工','资源安排与阶段交付物','验收、退出和扩大推广条件']],
  ['material-rd-acceptance','研发项目验收汇报','product-pm-rd-acceptance','pptx',['rd-acceptance'],[
    '项目来由、立项目标与范围变更','可观察的验收标准、实测证据和差异','成果交付、交维与遗留整改','提请审议范围和复验条件']],
  ['material-product-progress-roadmap','产品进展与规划','product-pm-product-progress-roadmap','pptx',['product-progress-roadmap'],[
    '需求背景与产品定位','同一场景的前期基础、本期变化、可用范围与客户价值','差距分析和优先方向','阶段目标、里程碑与检验方法']],
  ['material-product-launch-plan','产品发布方案','product-pm-product-launch-plan','pptx',['product-launch-plan'],[
    '产品定位、目标客户、业务场景和价值','首发范围、渠道、上市节奏与推广安排','定价、销售、交付、客服与发布后复盘','测试、部署回退、风险责任与审议建议']],
].map(([id,name,skill,format,templates,criteria])=>({
  id,name,skill,format,templates,criteria,
  tool:({docx:'office_create_document',xlsx:'office_generate_workbook',pptx:'office_create_template_presentation'})[format],
}))

// Select by exact UI preset. No fallback to free-form reports, including on missing templates.
export function selectCase(id) {
  const entry=cases.find(c=>c.id===id)
  if(!entry) throw new Error('不在八类专项验收范围内')
  return entry
}

// An isolated session per request. Only a natural question and raw files go to the runner.
// No model is started here. Keep rubrics, references and answers outside the workspace.
export function prepareBatch(requests) {
  if(requests.length!==cases.length || new Set(requests.map(r=>r.id)).size!==cases.length)
    throw new Error('每轮须完整覆盖八类且每类一次')
  return requests.map(({id,request,files})=>{
    const entry=selectCase(id)
    if(!request?.trim() || !Array.isArray(files) || files.some(f=>typeof f!=='string'||!f.trim())) throw new Error('输入不完整')
    return {task:entry.id,request,files:[...files]}
  })
}

// Called with the observed preset, skill, tool and template from the same session as
// the actual delivered artifact. Never infer any of them from the request or filename.
export function checkRoute(id, observed) {
  const entry=selectCase(id)
  const {preset,skill,tool,templateId,format}=observed
  if(preset!==id || skill!==entry.skill) throw new Error('入口或技能不匹配')
  if(tool!==entry.tool || format!==entry.format) throw new Error('交付工具或格式不匹配')
  if(entry.templates.length ? !entry.templates.includes(templateId) : !!templateId)
    throw new Error('模板不匹配')
}

// A missing or disqualified category has no score. Never average it away.
// Requires the independent reviewers' evidence; this is not an automated content grade.
export function reviewCase(id, observed) {
  checkRoute(id,observed)
  if(observed.direct!==true || observed.editable!==true || !observed.artifactHash?.match(/^[a-f0-9]{64}$/)
    || !observed.session || !observed.receipt) throw new Error('缺少原始交付、会话或交付回执')
  if(id==='task-competition' && !(observed.search && observed.openedOfficialPages?.length>=2))
    throw new Error('本次联网竞品题需核对检索和逐方原文')
  if(id==='task-weekly' && observed.sameText!==true) throw new Error('周报正文与 Word 未核对一致')
  const reviews=observed.reviews
  if(!Array.isArray(reviews)||reviews.length<2||new Set(reviews.map(r=>r.reviewer)).size!==reviews.length)
    throw new Error('至少需要两位不同评审')
  const scores=reviews.map(r=>{
    if(!r.reviewer || !Array.isArray(r.points) || r.points.length!==5 ||
      Array.from(r.points).some(n=>!Number.isInteger(n)||n<0||n>20) ||
      !r.basis?.trim() || typeof r.usable!=='boolean')throw new Error('逐项评分并附证据位置及可用性判断')
    return r.points.reduce((a,b)=>a+b,0)
  })
  const min=Math.min(...scores)
  return {id,score:min/10,passed:min>=90 && reviews.every(r=>r.usable && !r.veto)}
}
