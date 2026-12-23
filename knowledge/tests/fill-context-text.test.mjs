import test from 'node:test'
import assert from 'node:assert/strict'
import { relevantContext } from '../src/fill-context-text.ts'

const select = (lines, limit) => relevantContext(lines.join('\r\n'), ['星桥'], limit)

test('Only a topic match in the screened content qualifies a source', () => {
  const other = '2026年6月远航项目月报\n完成接口验收\n项目负责人：星桥\n账号：星桥'
  for (const words of [[], [''], ['星桥'], ['星桥','项目','目标','月报','2026年']]) {
    assert.equal(relevantContext(other,words),'')
  }
  assert.equal(relevantContext('远航计划\n交付第一阶段成果',['星桥']),'')
  assert.equal(relevantContext('Ａｌｐｈａ 工具月报\n交付演示版本',['Alpha工具']),'Ａｌｐｈａ 工具月报\n交付演示版本')
})

test('Monthly reports preserve dates and distinguish progress from next month’s plan', () => {
  const report = ['星桥项目研发月报','2026年6月','一、本月主要工作','• 2026-06-18 完成演示版本。','二、下月工作计划','• 完成兼容性验证。','• 输出联调报告。']
  assert.equal(select(report),report.join('\n'))
})

test('When the topic appears in a section title its evidence stops at a different project', () => {
  const rows = ['2026年度项目任务书','一、星桥系统','项目目标','提供离线核对功能','主要交付物','应用程序及配套使用手册','二、远航系统','项目目标','交付地图库']
  assert.equal(select(rows),rows.slice(0,6).join('\n'))
})

test('Word milestones beyond the first 3500 characters retain their plan heading and dates', () => {
  const plan = ['星桥项目','2026年度工作计划','一、技术路线',
    ...Array.from({length:180},(_,i) => '星桥的第'+i+'次内部交流提出了架构讨论意见和需求背景。'),
    '二、考核目标','应提供离线演示程序、使用手册和验证记录。','三、年度关键里程碑',
    '时间节点\t里程碑\t对应课题','2026年6月\t完成原型验证\t课题一','2026年Q4\t完成试点并输出评估报告\t课题二']
  for (const limit of [undefined,190]) {
    const out = select(plan,limit)
    assert.ok(out.length <= (limit ?? 3500))
    assert.match(out,/星桥项目\n2026年度工作计划/u)
    assert.match(out,/二、考核目标\n应提供离线演示程序、使用手册和验证记录。/u)
    assert.match(out,/三、年度关键里程碑[\s\S]*2026年6月\t完成原型验证[\s\S]*2026年Q4\t完成试点并输出评估报告/u)
  }
})

test('Labelled contacts, financial lines and unlabelled roster entries do not become evidence', () => {
  const rows = ['星桥项目任务书','预计投入 12.6 万元','实际支出 ￥3,000','经费预算：100','项目负责人：李四',
    '张三负责接口适配','联系方式','王五','邮箱：example@example.org','138 0000 0000','010-12345678',
    '项目人员名单','赵六、吴七','郑八','账号：demo','密　码：password123','API_KEY=x123','二、阶段进展','已完成部署。']
  assert.equal(select(rows),'星桥项目任务书\n二、阶段进展\n已完成部署。')
})

test('A Word key-value form preserves technical targets without forwarding personal field values', () => {
  const form = ['项目名称\t星桥\t负责人\t李四','一、项目研究目标',
    ...Array.from({length:80},(_,i) => '星桥第'+i+'轮需求讨论的背景说明。'),
    '二、考核指标','语音识别 WER ≤ 8%。','端到端执行成功率目标为95%。','长流程适配测试应覆盖异常恢复。',
    '三、主要交付物','操作手册、源代码、测试报告']
  const out = select(form,175)
  assert.doesNotMatch(out,/负责人|李四/u)
  assert.match(out,/项目名称\t星桥/u)
  assert.match(out,/二、考核指标\n语音识别 WER ≤ 8%。\n端到端执行成功率目标为95%。\n长流程适配测试应覆盖异常恢复。/u)
  assert.match(out,/三、主要交付物\n操作手册、源代码、测试报告/u)
})

test('Table labels protect unlabelled amount and personnel cells across rows', () => {
  const word = ['项目名称\t交付物\t负责人\t预算（万元）','星桥\t试点版本\t许三\t13579','远航\t无关软件\t钱六\t24680']
  assert.equal(select(word),'星桥\t试点版本')
  const sheet = ['【计划 第1行】A1=项目名称\tB1=交付物\tC1=账号\tD1=金额',
    '【计划 第2行】A2=星桥\tB2=校验报告\tC2=testuser\tD2=12345',
    '【计划 第3行】A3=远航\tB3=无关软件\tC3=another\tD3=45678',
    '【人员名单 第1行】A1=星桥\tB1=王五']
  assert.equal(select(sheet),'【计划 第2行】A2=星桥\tB2=校验报告')
})

test('Word task tables handle repeated headers, intervening rosters and a reassigned column', () => {
  const header = '任务序号及名称\t承担单位\t任务负责人\t目标\t研究内容\t考核指标\t预期成果及时间点'
  const rows = ['星桥任务书',header,
    '子任务甲\t示例科技有限公司\t郑小甲\t提升识别率\t语音评测\tWER ≤ 8%\t6月交付演示程序',
    header,'子任务乙\t示例研究院\t李小乙\t提升稳定性\t长流程验证\t成功率95%\t原型系统',
    '姓名\t性别\t员工编号\t所在单位\t职务\t职称\t主要任务',
    '赵小丙\t女\t564321\t示例研究院\t经理\t工程师\t星桥已完成初验',
    '序号\t名称\t交付物\t时间\t目标\t考核指标\t备注',
    '3\t星桥\t复核报告\t9月\t覆盖异常场景\t100%\t按计划']
  const out = select(rows)
  assert.doesNotMatch(out,/负责人|郑小甲|李小乙|赵小丙|564321|已完成初验/u)
  for (const fact of ['WER ≤ 8%', '长流程验证','成功率95%','原型系统','复核报告','100%']) {
    assert.ok(out.includes(fact),fact)
  }
})

test('Unlabelled Word organization/name pairs are screened even with a merged organization cell', () => {
  const out = select(['星桥任务书',
    '子课题一\t示例技术有限公司\t原小甲\t6月交付联调记录',
    '子课题二\t\t杜小乙\t完成验收验证',
    '子课题三\t倪小丙\t示例研究院\t输出原型系统',
    '阶段进展','任务\t承担单位\t负责人\t成果','星桥\t示例研究院\t刘小丁\t部署工具',
    '', '子课题四\t吴小戊\t示例研究院\t完成回归验证'])
  assert.doesNotMatch(out,/原小甲|杜小乙|倪小丙|刘小丁|吴小戊/u)
  for (const fact of ['6月交付联调记录','完成验收验证','输出原型系统','星桥\t示例研究院\t部署工具','子课题四\t示例研究院\t完成回归验证']) {
    assert.ok(out.includes(fact),fact)
  }
})

test('PDF and presentation labels stay attached to the matching facts', () => {
  const excerpts = ['【第1页·正文】星桥阶段进展','【第1页·正文】联系人：孙四','【第2页·正文】已完成联调','【第3页】2026年7月将交付测试版']
  assert.equal(select(excerpts),[excerpts[0],...excerpts.slice(2)].join('\n'))
})

test('Long lines are scanned to the end and limits are respected', () => {
  const text = '背景介绍。'.repeat(850) + '星桥目标是实现端侧预览。'
  assert.match(relevantContext(text,['星桥'],50),/星桥目标是实现端侧预览。/u)
  for (const limit of [0,-5,NaN,Infinity]) assert.equal(relevantContext(text,['星桥'],limit),'')
})
