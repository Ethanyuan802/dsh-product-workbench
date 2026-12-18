import { reportStructure } from './report-structure.js';
import { checkRatios } from './fact-check.js';
import { assetReviewRecord } from './quality-scenarios.js';
import { OfficeError } from './runtime.js';
import { dependencyIssue, proofGap } from './excel-release.js';
import { testRecord, unsupportedTests, supportedPass } from './acceptance-evidence.js';
const array = (v)=>Array.isArray(v) ? v : [];
const object = (v)=>v && typeof v === 'object' && !Array.isArray(v) ? v : {};
const str = (v)=>typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
const pending = /待(?:验收|核实|核验|验证|决策|确认|定|补充|评审|提供|明确)|未(?:确定|确认|明确|验证|提供|开展|评审|定|决)|尚无|暂无|无记录|无依据|缺少|待测|未知/iu;
const blank = (value)=>!value || pending.test(value) || /^(?:[-—/]+|无|N\/A|TBD|不详|无数据)$/iu.test(value);
const evidence = (v)=>!blank(v) && /(?:(?:[A-Z][A-Z0-9_./#:-]*|记录|报告|日志|决议|测试|纪要|用例|实测|版本|证据|审批|编号|登记|验证|清单|规则|附件)[\s#：:.\-]*\d|\d+页|https?:\/\/\S+|《[^》]+》|\.(?:pdf|xlsx?|pptx?|docx?|log|csv|txt)\b)/iu.test(v);
const negative = /(?:不应|不能|不得|未能|无法|不可|并非|避免|例如|反例|错误示例|拟验证|待验证|目标为|预期为|假设|若|如果|仅当|通过后|通过时|通过前|通过才)/u;
const exclusive = /互斥|择一|二选一|只取其一|不叠加|不合计|不可叠加|不作跨方式合计/u;
const affected = /结果(?:保留|留存|保存)|(?:留存|保留|保存)期(?:限)?|暂(?:缓|不)删除|暂不清理|到期删除/u;
const issue = (s)=>s.replace(/[\r\n\t]+/gu, ' ').slice(0, 90);
const at = (cell)=>(cell.page ? '第' + cell.page + '页 ' : '') + cell.field;
function collect(kind, raw) {
    const cells = [], rows = [];
    const add = (field, v, page)=>{
        const value = str(v);
        if (value) cells.push({
            field,
            value,
            page
        });
    };
    add('title', raw.title);
    if (kind === 'template') {
        const pages = array(raw.slots);
        const slots = pages.length ? pages : [
            object(raw.fields)
        ];
        for (const [i, slot] of slots.entries()){
            const grouped = new Map();
            for (const [name, v] of Object.entries(object(slot))){
                const value = str(v);
                if (!value) continue;
                add(name, v, pages.length && raw.presentationMode !== 'discussion' ? i + 1 : undefined);
                const m = /^(.*_r\d+)c(\d+)$/u.exec(name);
                if (m) {
                    const r = grouped.get(m[1]) ?? {
                        field: m[1],
                        values: {},
                        page: pages.length && raw.presentationMode !== 'discussion' ? i + 1 : undefined
                    };
                    r.values[m[2]] = value;
                    grouped.set(r.field, r);
                }
            }
            rows.push(...grouped.values());
        }
    } else if (kind === 'workbook') {
        for (const [field, v] of Object.entries(object(raw.fields)))add('fields.' + field, v);
        for (const [name, table] of Object.entries(object(raw.tables))){
            for (const [i, entry] of array(table).entries()){
                const field = 'tables.' + name + '[' + i + ']', values = Object.create(null);
                for (const [key, v] of Object.entries(object(entry))){
                    values[key] = str(v);
                    add(field + '.' + key, v);
                }
                rows.push({
                    field,
                    values
                });
            }
        }
    } else {
        const key = kind === 'document' ? 'blocks' : 'slides';
        for (const [i, part] of array(raw[key]).entries()){
            const unit = object(part), field = key + '[' + i + ']', page = kind === 'deck' ? i + 1 : undefined;
            for (const name of [
                'title',
                'subtitle',
                'body',
                'note',
                'text',
                'exception'
            ])add(field + '.' + name, unit[name], page);
            for (const name of [
                'items',
                'bullets',
                'insights',
                'nextSteps'
            ])array(unit[name]).forEach((s, j)=>add(field + '.' + name + '[' + j + ']', s, page));
            if (unit.type === 'alternatives') add(field + '.rule', '两种方式互斥，任选其一，不合计', page);
            for (const list of [
                'steps',
                'options'
            ])array(unit[list]).forEach((option, j)=>{
                for (const [k, v] of Object.entries(object(option)))add(field + '.' + list + '[' + j + '].' + k, v, page);
            });
            const cols = array(unit.columns).map(str);
            for (const [j, rawRow] of array(unit.rows).entries()){
                const path = field + '.rows[' + j + ']', values = Object.create(null);
                array(rawRow).forEach((v, k)=>{
                    values[cols[k] || String(k)] = str(v);
                    add(path + '[' + k + ']', v, page);
                });
                rows.push({
                    field: path,
                    values,
                    page
                });
            }
        }
    }
    return {
        cells,
        rows
    };
}
function launchScope(value) {
    if (blank(value)) return false;
    const when = /(?:\d{4}年)?(?:\d{1,2}|[一二三四五六七八九十]+)月(?:\d{1,2}日?)?|\d{4}[-/.]\d{1,2}(?:[-/.]\d{1,2})?|\d{1,2}[/.-]\d{1,2}日?|(?:本|下|这)(?:月|周[一二三四五六日天]?|季度)|(?:\d{4}年?)?(?:Q[1-4]|第?[一二三四1-4]季度)|(?:今|明|后)天|即日|\d{1,2}(?:日|号)(?:\d{1,2}时)?|\d{1,2}:\d\d/giu;
    const input = value.normalize('NFKC');
    if (!input.match(when)) return false;
    const rest = input.replace(when, '').replace(/发布|上线|正式|时[间点]|范围|对象|计划|预计|窗口|定于|开始|生效|凌晨|上午|下午|晚上|月底|月初|中旬|上旬|下旬|[\d\s,，。；;:：至到在于的年月日时分点/|~—–-]+/gu, '');
    return rest.length > 0;
}
function claimsLaunch(value) {
    const claim = /(?:同意|批准|可以|允许|建议(?:立即)?|已经|已获准|准予|可|决定)(?:立即|正式|直接)?(?:发布|上线|放行)|(?:已经|已)?具备(?:正式)?(?:放行|发布|上线)条件|(?:发布|上线|放行)条件(?:已经|已)?(?:满足|具备)/u;
    return value.split(/[。；;！!\n]/u).some((sentence)=>{
        for (const clause of sentence.split(/[，,]/u)){
            const match = claim.exec(clause);
            if (!match) continue;
            const prefix = clause.slice(0, match.index);
            if (/是否|能否|可否|[?？]|示例|反例|假设/u.test(clause) || /若|如果|仅当|通过后|补齐后|满足后|待审|提请|请示|申请|拟请|建议讨论|讨论|不代表|不等于|不能认定|无法判断|尚未|并非|禁止|不得|不可|暂不|未能|未获|未予|无权|不能|不可|没有|(?:未|不|无|非|拟|待|请|才|方)\s*$/u.test(prefix)) continue;
            if (/^(?:后|时|前|才|方可|与否|吗|么|的条件|的前提)/u.test(clause.slice(match.index + match[0].length).trimStart())) continue;
            if (/(?:若|如果|仅当|通过后|补齐后|满足后|完成后).*[，,]/u.test(sentence.slice(0, sentence.indexOf(clause)))) continue;
            return true;
        }
        return false;
    });
}
function reviewTraceability(rows, warn) {
    const identifiable = rows.map(({ field, values })=>{
        const entries = Object.entries(values);
        const code = entries.find(([k])=>/^(?:(?:需求|用例|指标|测试|功能)?编号|ID|需求ID|用例ID|测试ID|指标ID|用例)$/iu.test(k.trim()))?.[1] ?? '';
        return {
            field,
            values,
            code: code.toUpperCase().replace(/[－–—]/gu, '-'),
            text: entries.map(([, v])=>v).join(' ')
        };
    });
    const tests = new Map();
    for (const { code, text } of identifiable){
        const key = code.match(/^(?:TC|AC|CASE)[-_]?\d+(?![A-Z0-9])/u)?.[0];
        if (!key) continue;
        if (tests.has(key)) warn(key + ' 用例编号重复，请区分测试对象后核对引用。');
        tests.set(key, text);
    }
    for (const { field, values, code, text } of identifiable){
        const loc = code.match(/^[A-Z]+[-_]?\d+/u)?.[0] || field;
        const evidence = Object.entries(values).filter(([k])=>/证据|依据|取数|数据来源|核验方式/u.test(k)).map(([, v])=>v).join(' ');
        if (/(?:率|覆盖|占比|全量|全部)/u.test(text) && /(?:^|[^\d.])100(?:\.0+)?\s*[%％]/u.test(text) && /抽查|抽检|抽样/u.test(evidence) && !/全量|逐条|全数|全检|逐笔|总体对账|逐项比对/u.test(evidence) && !/样本内|抽样范围|抽检样本|抽样合格率|抽检通过率|样本通过率/u.test(text)) warn(loc + ' 只见抽样证据，不能证明总体达到 100%。请核对分母和全量记录，或将结论限定为样本内结果。');
        if (!/^(?:FR|R|REQ|F)[-_]?\d+/u.test(code)) continue;
        const refs = Object.entries(values).filter(([k])=>/用例|验收|测试|覆盖/u.test(k)).map(([, v])=>v).join(' ').toUpperCase().replace(/[－–—]/gu, '-');
        const keys = [
            ...new Set(refs.match(/\b(?:TC|AC|CASE)[-_]?\d+\b/gu) ?? [])
        ];
        if (!keys.length || !tests.size) continue;
        const missing = keys.filter((k)=>!tests.has(k));
        if (missing.length) warn(loc + ' 在本稿用例表未找到 ' + missing.join('、') + '，请核对外部引用或补齐用例。');
        const linked = keys.filter((k)=>tests.has(k)).map((k)=>tests.get(k));
        if (!linked.length) continue;
        const coverage = linked.join(' ');
        const where = loc + ' 对应 ' + keys.join('、');
        if (/业务.{0,20}提交|提交.{0,8}业务|完成.{0,6}(?:交易|入账|落库)/u.test(text) && !/无需提交|不提交|禁止提交|不得提交/u.test(text) && !/提交|办理成功|受理成功|业务成功|交易成功|成功交易|成功业务记录|入账|落库|回执|订单生成/u.test(coverage)) warn(where + ' 未见业务提交结果。请在关联用例核对实际办理结果、唯一业务记录与失败后的状态，不能只验证前置步骤。');
        if (/(?:代理|进程|服务|组件|客户端)(?:异常|崩溃|故障|宕机|失效|不可用)/u.test(text) && !/崩溃|故障|宕机|异常退出|(?:服务|组件|代理|进程|客户端)(?:异常|失效|中断|不可用)|模拟.{0,6}(?:退出|停止|中断)/u.test(coverage)) warn(where + ' 未见组件实际发生故障的验证。普通用户无权停用与组件异常时系统仍能按要求运行需要分别验收。');
        if (/P0/iu.test(text) && linked.every((v)=>/P[12]/iu.test(v) && !/P0/iu.test(v))) warn(where + ' 仅关联了低优先级用例，请核实本期是否有必测项。');
    }
}
export function reviewContent(kind, raw, options = {}) {
    const data = object(raw), id = str(data.templateId);
    const { cells, rows } = collect(kind, data);
    const notes = new Set(), issues = new Set();
    const warn = (v)=>{
        if (notes.size < 24) notes.add(v);
    };
    const block = (v)=>{
        if (issues.size < 8) issues.add(v);
    };
    if (kind === 'deck' || kind === 'template') {
        const categories = [
            [
                /请领导拍板|请您拍板|需要领导拍板|本次请拍板|给领导看|领导要知道|建议你|你可以直接|建议您先/u,
                '把对读者的指令改为承担单位的工作建议。明确请示事项可保留。'
            ],
            [
                /本稿未提供|原稿没写|(?:本次|当前|暂时|暂不|本页|此处)(?:不报|不写|不列|不填|不提供)(?:收益|指标|数据|数字|数字化成效|数值|业绩)|我方已核的是|本次不作.{0,6}承诺|原稿(?:界面|任务)?示意|原稿典型|本次产品说明中|原文未列|原稿未列|本次材料未|附件披露|本页要讲|这一页讲|下页介绍|原文没有提|材料里没写|先看这页|本页展示的是/u,
                '删去编稿说明，写明经核实的进展和实际影响。资料缺失不能推断工作未开展。'
            ],
            [
                /胜负手|跑出首单|把.{1,12}跑通|先跑起来|先做深|先做.{0,8}可用|先算清.{0,8}什么|先堆叠功能|走通.{0,6}配发|免手填|自动接模(?!型)|不急于铺开|堆场景|少把资料搬|先测.{1,9}再扩|未达先缩|后评管理|拿.{0,8}结果说话|用脚投票|从[“「]能用[”」]走向|先不扩|怎么扩|扩不扩|只讲概念|怎么验[？?]|到底能不能|到底先做什么/u,
                '将口号、对话改为具体业务变化、实施范围或下一步工作。'
            ],
            [
                /(?:建议(?:线|门槛|阈值|达标率)|建议.{0,9}(?:目标|成功率|完成率|通过率)).{0,25}\d+(?:\.\d+)?[%％]|未达建议线/u,
                '核对建议指标的依据。已有要求保留并写明范围。没有依据时改为对照方法及据此作出的业务决策。'
            ],
            [
                /全面赋能|持续赋能|全方位赋能|打造增长新引擎|形成管理闭环|形成可用闭环|构建能力闭环|打通.{0,8}闭环|闭环已打通|构建生态矩阵/u,
                '说明谁在什么条件下能完成哪项工作，保留有据的业务结果。'
            ]
        ];
        for (const [pattern, advice] of categories){
            const hits = [];
            for (const c of cells){
                if (/^(?:需求原话|客户原话|访谈原文|原文摘录|用户原话|引文)[：:\s]/u.test(c.value) || /^(?:“[^”]+”|「[^」]+」)$/u.test(c.value)) continue;
                const found = pattern.exec(c.value);
                if (found) hits.push(at(c) + '「' + found[0] + '」');
                if (hits.length === 3) break;
            }
            if (hits.length) warn('汇报文风提醒（正式呈报时）' + hits.join('、') + '。' + advice + '原话引文或用户指定风格除外。');
        }
    }
    if (kind === 'deck') for (const [i, rawSlide] of array(data.slides).entries()){
        const slide = object(rawSlide), chart = object(slide.chart);
        if (slide.type !== 'chart-with-insights') continue;
        const lines = array(chart.series).map((s)=>array(object(s).values).map(Number));
        const n = array(chart.x).length;
        if (n < 2 || !lines.length || lines.some((t)=>t.length !== n || !t.every(Number.isFinite))) continue;
        const report = [
            str(slide.title),
            ...array(slide.insights).map(str)
        ].join('。');
        const fmt = (x)=>Number(x.toPrecision(10));
        const spread = (j)=>fmt(Math.max(...lines.map((t)=>t[j])) - Math.min(...lines.map((t)=>t[j])));
        const start = spread(0), end = spread(n - 1);
        if (lines.length > 1 && (/差(?:距|异|值|额|幅)(?:明显|逐步|持续|正在|有所|进一步|已)?(?:变小|缩小|缩窄|收窄|收敛)/u.test(report) && start <= end || /差(?:距|异|值|额|幅)(?:明显|逐步|持续|正在|有所|进一步|已)?(?:扩大|变大|拉大|加大)/u.test(report) && start >= end)) {
            warn('图表 ' + (i + 1) + ' 的极差首期为 ' + start + '，末期为 ' + end + '，与差距变化的表述可能不符。请说明比较区间和系列。');
        }
        if (lines.length === 1 && /逐(?:月|周|年|日|期)|持续|连续/u.test(report)) {
            const v = lines[0];
            if (/(?:逐[月周年日期]|持续|连续)(?:上涨|增长|提高|升高|上升)/u.test(report) && v.some((x, k)=>k && x <= v[k - 1]) || /(?:逐[月周年日期]|持续|连续)(?:下降|下滑|回落|降低)/u.test(report) && v.some((x, k)=>k && x >= v[k - 1])) warn('图表 ' + (i + 1) + ' 的序列并未逐期同向变化，请区分首末变化和连续趋势。');
        }
    }
    if (kind === 'workbook' && [
        'pm-release-plan-v1',
        'pm-operator-competitor-matrix-v2',
        'pm-competitor-matrix-v1'
    ].includes(id)) {
        const f = object(data.fields);
        if (str(f.dataNote).length > 300) warn('数据说明过长。将客户任务、已有工作、主要判断、取舍和下一步写进业务首页，事实明细留在相应表行。');
        if (str(f.keyFinding) && !str(f.businessContext)) warn('已有主要判断，请补充具体客户任务和业务影响。按要求只填明细时可省略首页。');
    }
    if (kind === 'workbook' && id === 'pm-release-plan-v1') {
        const problem = dependencyIssue(rows.filter((r)=>r.field.startsWith('tables.releaseRows[')).map((r)=>r.values));
        if (problem) block(problem);
    }
    const all = cells.map((c)=>c.value).join('\n');
    const values = new Map(cells.map((c)=>[
            c.field,
            c.value
        ]));
    const get = (field)=>values.get(field) ?? '';
    const weekly = kind === 'document' && /周报|本周(?:进展|产出|工作)/u.test(all);
    const requirements = kind === 'document' && /PRD|需求分析|拟评审|需求评审|产品需求|验收清单/iu.test(all) || id === 'pm-requirements-v1';
    if (kind === 'document' && /需求|PRD|验收|测试用例/iu.test(all)) reviewTraceability(rows, warn);
    const billing = /计点|扣点|点数|每实例每天|元\s*\/\s*点|实例日|\d+\s*实例\s*[×x*]/iu.test(all);
    const retryPending = cells.some((c)=>/(?:重试|重跑).{0,28}(?:未定|未确认|待确认|待定|尚未明确|取决于)|(?:待确认|未定).{0,16}(?:重试|重跑)/u.test(c.value)) || rows.some((r)=>/重试|重跑/u.test(Object.values(r.values).join('')) && Object.values(r.values).some((v)=>pending.test(v)));
    const reserved = affected.test(all);
    const draft = /待评审|尚未评审|未经评审|暂无评审记录/u.test(all);
    const scoped = kind === 'template' || kind === 'deck' || requirements || weekly || id.startsWith('pm-');
    if (kind === 'template' && object(array(data.slots)[0]).title && id !== 'rd-acceptance' || kind === 'deck' && array(data.slides).length >= 3) {
        const themes = kind === 'template' ? array(data.slots).slice(1).filter((x)=>Object.values(object(x)).some((v)=>str(v))).length : array(data.slides).filter((x)=>![
                'cover',
                'agenda',
                'closing'
            ].includes(str(object(x).type))).length;
        if (themes === 1) warn('整稿只有一个实质主题。如需完整汇报，请回到原件补充具体过程、选择依据和验证安排。单页简报按要求保留。');
        if (/竞品|同行|厂商对标|友商/u.test(all) && !/(?:对比|相比|限于|适用|只在|前提|限制|不同|代价|差距|区别|依赖|取舍|差异)/u.test(all)) warn('同行部分缺少可比条件或差异。补充各方在同一任务中的具体做法、适用限制和对本项目的影响。');
    }
    if (kind === 'document' && !weekly && /需求分析|产品需求|需求规格|PRD/iu.test(str(data.title))) {
        const blocks = array(data.blocks).map(object);
        const first = blocks.find((b)=>str(b.text));
        if (first && str(first.text) === str(data.title)) warn('需求分析正文重复了文档标题，请直接写项目背景和需求来源。');
        const intro = blocks.slice(0, 5).map((b)=>str(b.text)).join(' ');
        if (/^(?:[一1.、\s]+)?(?:评审结论|优先级|验收条件)/u.test(intro.trim())) warn('需求分析先写客户任务、困难、已有进展与改进目标，再交代本次评审范围。');
        const labels = blocks.flatMap((b)=>b.type === 'heading' ? [
                str(b.text)
            ] : b.type === 'table' ? array(b.rows).map((r)=>str(array(r)[0])) : []);
        if (labels.some((s)=>/^(?:[一二三四五六七八九十0-9.、（）、\s]+)?(?:优先替谁解决哪一步的问题|首版交(?:付)?到什么程度就值得(?:试用|用)|哪条证据会改变这个选择)[？?]?$/u.test(s))) block('需求分析出现了写作提示。用陈述句说明需求来源、现有困难、拟交付能力和验证办法。请勿将内部提问写入标题或行名。');
        else if (labels.some((s)=>/[？?]$/u.test(s) && !/^客户原话|访谈|用户提问/u.test(s))) warn('请把作者设问改为业务标题，需保留的访谈原话可照录。');
    }
    if (requirements && kind === 'document' && !weekly && array(data.blocks).length >= 4) {
        if (!/(?:失败|异常|撤销|重试|超时|误|不满足|拒绝|冲突|回退|例外|不允许|阻断)/u.test(all)) warn('尚未找到异常分支，请说明失败后用户看到什么、如何恢复和怎样复测。');
        if (!/(?:验收|预期|判据|测试|用例|复核)/u.test(cells.filter((c)=>c.field !== 'title').map((c)=>c.value).join(' '))) warn('需求正文缺少可验证的预期结果，请按任务补充操作和通过条件。');
    }
    if (kind === 'document') for (const c of cells){
        if (/(?:成功率|通过率|正确率|可用率).{0,6}(?:耗时|时延|延迟|等待时间).{0,5}不低于|(?:耗时|时延|延迟|等待时间).{0,5}(?:和|及|、)成功率.{0,5}不低于/u.test(c.value)) warn(at(c) + ' 成功率与耗时的优劣方向相反。拆开判定，核对成功率是否不低于基线、同分位耗时是否不高于基线。');
    }
    const unresolved = cells.filter((c)=>pending.test(c.value));
    const hasTestRef = (s)=>/(?:测试报告|实测记录|演示记录|回放记录|验证记录|用例|日志|TR|TC)[\s#编号：:./_-]*[A-Z0-9-]*\d|(?:测试|实测|验收|演示|回放|日志).{0,16}\.(?:pdf|xlsx?|log|csv|docx?)\b/iu.test(s);
    for (const c of cells){
        const value = c.value, loc = at(c);
        if (/[%％]|百分点/u.test(value)) for (const issue of checkRatios(value))warn(loc + " " + issue);
        if (/并并列(?:列出|出)?缺|并列列出(?:缺|遗漏)|去重并并列/u.test(value) && !negative.test(value)) block(loc + ' 有重复字词，请改为“去重，并逐条列出缺失字段”。');
        if ((reserved || weekly || requirements || id === 'pm-release-plan-v1') && /回收(?:运行)?容器(?:与|及|和|、)(?:处理)?(?:结果|存储)(?!保留|留存|保存|分开)|回收(?:处理)?结果(?:[，。；、！\s]|$)/u.test(value) && !/(?:不|禁止|暂缓|不得|勿|不能|无需|暂不|切勿)回收|不含结果|表述有误|有歧义|冲突|歧义|错误示例|是否回收|到期后?回收|期满后?回收|核对回收结果|查看回收结果|记录回收结果/u.test(value)) block(loc + ' 回收容器与回收结果存在冲突。仅写明已确认的回收对象，结果保留期限与到期处置另核。');
        if (!scoped) continue;
        if ((requirements || kind === 'template') && /去重.{0,8}(?:自动|并|强制)(?:补齐|填充|补全)(?:缺失|缺项|缺少|字段)/u.test(value) && !negative.test(value)) {
            const message = loc + ' 核对补录权限和来源。仅要求列缺项时改为“去重并列出缺失字段”，补录人另确认。';
            if (/仅(?:需|要求)?列出缺|不自动补|不得补值|只提示缺/u.test(all)) block(message);
            else warn(message);
        }
        if (billing) {
            if (retryPending && /(?:失败后)?(?:重试|重跑)(?:后|时|场景|样本|仍).{0,30}(?:均|都|仍|必须|应|固定|按|计|为|显示)\s*\d+(?:\.\d+)?\s*点/u.test(value) && !/(?:无|不含|未发生|排除|没有)重试|仅记录|实际|实扣|实测|示例|假设|若|如果|已确认/u.test(value)) block(loc + ' 重试规则仍待确认。仅给无重试基准设预期，重试样本先记录事件和点数差异。');
            if (retryPending && /同一实例.{0,12}(?:同一天|同日).{0,10}不重复(?:计|扣)点/u.test(value) && !/上报|相同事件|同一事件|同事件/u.test(value)) warn(loc + ' 请区分同事件重放、同日重试、跨日重试，未决规则不设扣点结论。');
            if (exclusive.test(all) && /(?:两种方式|两种模式|跨模式|跨方式|两案|两项|两方案)?合计(?:按|为|共|计)?\s*\d+(?:\.\d+)?\s*点/u.test(value) && !/不合计|不得|不应|禁止|不能|非合计|不可|反例|错误|不出现|日合计|选中|已选|单项|各自|各方式|各模式|仅计/u.test(value)) {
                const msg = loc + ' 互斥用量请分方案计算，选中一项后仅取该项点数。';
                if (/跨(?:模式|方式)|两(?:案|种方式|种模式|项|方案).{0,16}合计|合计按|互斥.{0,16}合计/u.test(value)) block(msg);
                else warn(msg);
            }
            if (/(?:上限|封顶).{0,8}\d+\s*点|\d+\s*点.{0,8}(?:上限|封顶)/u.test(value) && !pending.test(value)) warn(loc + ' 请核对独立的封顶规则。示例点数只适用于该组输入。');
            if (/(?:实例日|\d+\s*实例).{0,25}(?:等于|即|因此|按|代表).{0,10}并发/u.test(value)) warn(loc + ' 实例日无法确定并发，按起止窗口复算重叠峰值并核对配额。');
            if (/(?:连续使用|\d+\s*天).{0,12}(?:视为|等同|需要|须).{0,10}长任务/u.test(value)) warn(loc + ' 先区分每天可用、同一实例、同一任务和状态连续，再核实保活。');
        }
        if (/(?:闭环|全流程|链路|操作)可回放/u.test(value) && !negative.test(value) && !pending.test(value) && !hasTestRef(value)) warn(loc + ' 回放能力缺本项演示记录和环境，请保留流程说明，将回放列为待核实。');
        if (/(?:每|单)(?:个)?实例(?:均|由)?(?:独立|独占|共享)容器/u.test(value) && !pending.test(value) && !negative.test(value)) warn(loc + ' 请核实实例与容器映射，停用后回收容器不能说明独占或共享。');
        if (/去重结果与缺(?:失)?字段清单一致/u.test(value)) warn(loc + ' 分别对照标注分组和缺项字段，记录漏合并、误合并、缺项漏报和误报。');
        if (/停用与回收状态一致/u.test(value)) warn(loc + ' 请确认实例已停用，并按容器标识核对资源清单显示已释放。');
        if (requirements && draft && /(?:评审结论.{0,12}(?:成立|通过|批准|同意)|^需求成立[，。])/u.test(value) && !negative.test(value)) block(loc + ' 与待评审状态矛盾。改为“初步判断”或“拟评审事项”，有评审记录再写结论。');
        if (weekly && /计费系统(?:尚)?未(?:落地|部署|上线)/u.test(value) && /未(?:开展|开始)(?:计量|计费)?联调/u.test(all)) warn(loc + ' 联调进度不能说明系统建设状态，请核对上线依据或只写联调现状。');
        if (weekly && /再排期|重新排期|排期取消/u.test(value) && /对账|联调/u.test(all)) warn(loc + ' 核对已排窗口，单列实际联调进度及其影响。未确认变更时保留原排期。');
        if (weekly && /当期可下载|回收后.{0,16}下载/u.test(value) && !/摘要|时间戳|批次/u.test(value)) warn(loc + ' 停用前保存摘要，确认回收完成后再下载同批次比对，记录时间和摘要。');
        if (kind === 'template' && /^requirements_main_r\d+c1$/u.test(c.field) && /^(?:运营|上传人|操作人)[（(].*待确认/u.test(value)) block(loc + ' 提出部门应取自需求登记，操作角色另列，未知只写待确认。');
        if (kind === 'template' && /^staffing_team_r\d+c\d+$/u.test(c.field) && !blank(value) && !/^(?:\d+|[零一二三四五六七八九十百两]+)\s*(?:人|名)?$/u.test(value)) block(loc + ' 人数栏请填写人数，未知写待确认。岗位和系统用量另列。');
        if (kind === 'template' && /^staffing_staff_r\d+c[124]$/u.test(c.field) && /[（(]系统[）)]|按实例计点|实例日|元\/点|系统资源/u.test(value)) block(loc + ' 人员表仅列岗位和人力投入，系统用量填资源测算。');
        if (kind === 'template' && (/^(?:experience_overview|completion_summary|outcomes_summary|function_capabilities)$/u.test(c.field) || id === 'rd-acceptance' && /^(?:tests_description|decision_request|overview_facts|tests_summary|acceptance_summary)$/u.test(c.field))) {
            const unsupported = unsupportedTests(value);
            if (!unsupported.length) continue;
            const msg = loc + ' 请注明对应测试记录和适用环境，只有设计说明时写待验证。';
            if (id === 'rd-acceptance' || unsupported.some((sentence)=>/合成演示已验证|链路已按设计打通/u.test(sentence)) && !cells.some((item)=>testRecord(item.value))) block(msg);
            else warn(msg);
        }
    }
    for (const r of rows){
        const v = r.values, label = at(r), joined = Object.values(v).join(' ');
        const keyed = (pattern)=>Object.entries(v).find(([k])=>pattern.test(k))?.[1] ?? '';
        const schema = /^completion_tasks_/u.test(r.field) ? [
            '5',
            '4'
        ] : /^completion_metrics_/u.test(r.field) ? [
            '4',
            '3'
        ] : /^outcomes_results_/u.test(r.field) ? [
            '3',
            '4'
        ] : /^prereview_quality_/u.test(r.field) ? [
            '6',
            '4'
        ] : undefined;
        const status = schema ? v[schema[0]] ?? '' : keyed(/^(验收结果|实测结果|完成状态|验收结论|测试结论|验证结果|实际结果)$/u);
        const proof = schema ? v[schema[1]] ?? '' : keyed(/证据|记录编号|测试报告|实测记录|验证记录|用例编号|验收记录/u);
        if (!testRecord(proof) && unsupportedTests(status).length) {
            const msg = label + (schema ? 'c' + schema[0] : ' 验收结果') + ' 请补同一行的可定位实测记录，或将结论改为待验证。';
            if (schema || Object.keys(v).some((k)=>/实测记录|验证记录|测试报告|验收证据|验收记录/u.test(k))) block(msg);
            else warn(msg);
        }
        if (/^review_review_/u.test(r.field) && !blank(v['4']) && !evidence(v['4']) && blank(v['3']) && blank(v['2'])) block(label + 'c4 未提供专家预审记录，请把项目假设移至拟评审问题，意见栏写“未提供预审记录”。');
        if (/^review_review_/u.test(r.field) && !blank(v['4']) && !evidence(v['4'])) warn(label + 'c4 请核对专家意见原件和记录编号。');
        if (kind === 'workbook' && (r.field.startsWith('tables.releaseRows[') && v.status === '已完成' || r.field.startsWith('tables.requirementRows[') && v.result === '通过')) {
            if (proofGap(v.evidence)) warn(label + '.evidence 待补证，请填写原件位置。暂保留申报状态。');
            if (proofGap(v.verificationRecord)) warn(label + '.verificationRecord 待核验，请填写可定位的核验记录。');
        }
        if (kind === 'workbook' && r.field.startsWith('tables.comparisonRows[')) {
            for (const suffix of [
                'A',
                'B'
            ]){
                const citation = v['evidence' + suffix] ?? '', statement = v['description' + suffix] || v['competitor' + suffix + 'Status'] || '';
                const citeOnlyRequirements = /PRD|需求文档|共同需求/iu.test(citation) && !/演示|测试|实测|承诺|产品说明|日志|官网/u.test(citation);
                if (citeOnlyRequirements && /运行形态|生命周期|驻留|常驻|按任务/u.test(v.dimension + ' ' + statement)) warn(label + '.evidence' + suffix + ' 请逐项核对运行形态原文。若只来自本轮设定，改标场景假设。');
                if (citeOnlyRequirements && /^(?:支持|部分支持|不支持)$|已实现|已支持|已通过|已验证/u.test(statement) && !pending.test(statement)) block(label + '.evidence' + suffix + ' 共同需求无法证明方案能力，请补该方案记录或标为待核实。');
                if (/停用后.{0,20}(?:仍驻留|继续驻留|清理存量|停止新建|强制清理)/u.test(statement) && !/假设|拟|可能|是否/u.test(statement) && (!evidence(citation) || citeOnlyRequirements)) warn(label + '.description' + suffix + ' 任务结束和停用分开验证，补测停用时仍有在途任务。');
            }
            if (/均(?:已)?(?:支持|实现|具备|提供)|两案无差异/u.test(v.conclusion) && [
                v.evidenceA,
                v.evidenceB
            ].some((k)=>!evidence(k) || /PRD|共同需求/iu.test(k))) warn(label + '.conclusion 请分列共同要求、各方承诺和实测，缺证的一方保留待验证。');
        }
        if (billing && /(?:每实例每月|元\/实例月|预留包月)/u.test(joined) && /按.{0,8}点.{0,8}(?:估算|测算|计算|费用)/u.test(joined)) warn(label + ' 核对计价基数，按月报价用预留数量和周期，按点报价才使用点数，最低消费另列。');
    }
    if (kind === 'template' && id === 'product-launch-plan') {
        const gaps = [];
        const test = get('function_capabilities'), material = get('readiness_summary');
        if (!supportedPass(test) || /测试.{0,10}(?:待|未)|(?:本轮|最新|本次|复测|回归).{0,10}(?:失败(?![：: ]*0)|未通过|不通过|未达标)/u.test(test)) gaps.push('测试结论与报告');
        const assets = rows.filter((r)=>r.field.startsWith('readiness_assets_') && Object.values(r.values).some((v)=>v.trim()));
        const invalidReview = (value)=>blank(value) || negative.test(value) || /未|没有|没能|不予|不通过|不合格|未达标|无效|作废|取消|驳回|退回|否决|拒绝|撤回|失效|不批准|失败|审核中|评审中|待审|拟通过|待通过|不达标/u.test(value);
        const approved = (value)=>!invalidReview(value) && /(?:通过|完成审核|已审定|已批准|已核准|合格)(?=$|[\s，,。！!；;（(])/u.test(value);
        if (!approved(material) || !assets.length || !assets.every(({ values: v })=>approved(v['4'] ?? '') && !invalidReview(v['6'] ?? '') && assetReviewRecord(v['6'] ?? ''))) gaps.push('物料审核意见和记录');
        if (!launchScope(get('function_rollout'))) gaps.push('发布范围与时间');
        if (gaps.length) {
            const message = 'decision_request 无法判断是否具备放行条件，缺' + gaps.join('、') + '。请写明阻塞项、补证角色及复审安排，业务规则决议单列。';
            if (claimsLaunch(get('decision_request'))) block(message);
            else if (get('decision_request').trim()) warn(message);
            else if (cells.some((c)=>/^(?:review_summary|function_rollout|launch_schedule_r[1-4]c[1-4])$/u.test(c.field) && /已(?:经|获准|批准|具备|满足)/u.test(c.value) && claimsLaunch(c.value))) warn(message);
        }
        if (billing && exclusive.test(all)) {
            const costs = rows.filter((r)=>r.field.startsWith('cost_cost_') && /实例|计点|\d+\s*点|方式\s*[AB甲乙]|模式\s*[AB甲乙]/iu.test(Object.values(r.values).join(' ')));
            if (!exclusive.test(get('pricing_summary'))) block('第5页 pricing_summary 请在定价页本页写明互斥方式择一测算、不合计。');
            if (costs.length >= 2 && !costs.every((r)=>exclusive.test(Object.values(r.values).join(' ')) || /已选|未选|备选/u.test(Object.values(r.values).join(' ')))) block('第9页 cost_cost 请为各互斥报价行标注择一或已选、未选，合计只取选中行。');
            if (costs.filter((r)=>/已选/u.test(Object.values(r.values).join(' '))).length > 1) block('第9页 cost_cost 有多个已选互斥方案，请保留一个。');
        }
    }
    if (kind === 'template' && id === 'product-delivery-plan') {
        const open = unresolved.filter((c)=>c.field !== 'appendix_evidence' && c.page !== 1);
        const locations = new Map();
        for (const c of open){
            const where = c.page ? '第' + c.page + '页' : '正文';
            const group = locations.get(where) ?? [];
            group.push(c.field);
            locations.set(where, group);
        }
        if (locations.size) warn('仍为草稿，请按正文复查未决项，附录不能替代正文。' + [
            ...locations
        ].map(([p, k])=>p + ' ' + k.slice(0, 4).join('、') + (k.length > 4 ? ' 等' + k.length + '项' : '')).join('，'));
        if (reserved && /P0|最高优先/u.test(all) && !affected.test(get('experience_notes'))) warn('experience_notes 请将结果留存单列为验收条件，注明规则、执行验证和例外审批状态。');
    }
    if ((requirements || kind === 'deck') && /复核/u.test(all) && /发布/u.test(all) && (!/复核(?:已)?通过|通过后(?:可|方可|允许)?发布/u.test(all) || !/驳回|拒绝|退回|复核未通过|复核不通过/u.test(all) || !/补正|修改|返修|修正|更正|纠正/u.test(all) || !/重提|再提交|重新提交|重审|重新送审|重新发起/u.test(all))) warn('复核发布请补未复核、未通过和通过三种状态，补正重提权限及处理人未知时注明待确认。');
    if (requirements && /去重/u.test(all) && /试点准入|内部试点/u.test(all)) {
        const missing = [
            '必填字段',
            '去重键',
            '冲突取值',
            '规则版本',
            '研发验证记录'
        ].filter((k)=>!all.includes(k));
        if (missing.length) warn('试点准入请核对' + missing.join('、') + '，未具备时保留待验证。');
        if (/格式(?:错误|不符|异常)/u.test(all) && !/字段齐全|独立格式样本/u.test(all)) warn('请单测字段齐全但格式错误的文件，核对提示、批次是否有效和重提方式。');
        if (/\d+\s*条重复/u.test(all) && !/同键|同组|来源映射/u.test(all)) warn('标注重复键、缺项行号和重叠关系，分别核对合并映射与缺项清单。');
        if (/(?:缺项率|缺字段(?:条数)?占比|合并(?:条数)?占比)/u.test(all) && !/每百条/u.test(all)) warn('合并和缺项占比仅描述样本，效果对照每百条复核耗时和回问轮次。');
    }
    if (weekly && /下周/u.test(all) && /\d{2,}\s*天/u.test(all) && /跑完|运行|执行|各跑/u.test(all) && !/模拟|回放|起止日|分阶段/u.test(all)) warn('下周计划跨周，请区分模拟明细与实际运行，注明真实起止日期及周期结束后的复核。');
    if (kind === 'workbook' && id === 'pm-comparison-study-v1') {
        const actions = rows.filter((r)=>r.field.startsWith('tables.summaryRows[')).map((r)=>r.values.nextStep).join(' ');
        const ids = new Set(actions.match(/\bQ\d+\b/giu)?.map((s)=>s.toUpperCase()) ?? []);
        const missing = rows.filter((r)=>r.field.startsWith('tables.questionRows[') && ![
                '已确认',
                '不适用'
            ].includes(r.values.status) && /^Q\d+$/iu.test(r.values.id) && !ids.has(r.values.id.toUpperCase()));
        if (missing.length) warn('summaryRows.nextStep 未覆盖 ' + missing.map((r)=>r.values.id).slice(0, 30).join('、') + '，共 ' + missing.length + ' 项。先确认模式选择与计点基准再测费用，延期项注明原因。');
    }
    if (kind === 'deck' || kind === 'template' || kind === 'document' && /汇报|工作报告|述职报告/u.test(str(data.title))) {
        for (const note of reportStructure(cells.map((c)=>({
                field: c.field,
                text: c.value
            })), options))warn(note);
    }
    if (issues.size) throw new OfficeError('OFFICE_CONTENT_REVIEW', [
        ...issues
    ].join('\n'));
    return [
        ...notes
    ].map((s)=>s.length > 450 ? issue(s) + '…' : s);
}
