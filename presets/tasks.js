/** Workflows have distinct DSH presets so their unsent drafts stay independent. */
export const tasks = [
  {
    id: 'task-requirements', skill: 'product-pm-requirements',
    name: '需求分析', detail: '六维需求评审、Word PRD 与验收清单',
    firstQuestion: '你想分析哪个产品的什么需求？',
    englishName: 'Requirements analysis', englishDetail: 'Six-dimension review, Word PRD and acceptance checklist',
  },
  {
    id: 'task-competition', skill: 'product-pm-competition',
    name: '竞品研究', detail: '基于公开证据对比指定竞品',
    firstQuestion: '你想研究哪个产品方向或客户场景？',
    englishName: 'Competitor research', englishDetail: 'Compare selected competitors using public evidence',
  },
  {
    id: 'task-roadmap', skill: 'product-pm-roadmap',
    name: '版本路线图', detail: '本版交付、下版候选、后续验证',
    firstQuestion: '你要为哪个产品制定版本路线图？',
    englishName: 'Release roadmap', englishDetail: 'This release, next candidates and future validation',
  },
  {
    id: 'task-weekly', skill: 'product-pm-weekly',
    name: '生成周报', detail: '个人周报、本周产出与下周计划',
    firstQuestion: '这周你最想写进周报的一项进展是什么？',
    englishName: 'Weekly report', englishDetail: 'Personal progress, outcomes and next steps',
  },
]
