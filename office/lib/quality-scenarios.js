import { reviewCapacity } from './capacity.js';
import { OfficeError } from './runtime.js';
import { acceptanceValue, testRecord } from './acceptance-evidence.js';
export const scenarioInstructions = [
    'spec.kind 选一种。未知值省略。只传本轮涉及的最少记录，结果仅核对输入，不能当作实测。日期填 YYYY-MM-DD，时间戳含时区。',
    'capacity 只读插单试排。传 capacities?:[{owner,period,available?}] 和 items:[{id,owner,period,days?,status:committed|candidate|new,dependsOn?:[前置编号],decisionBy?:最晚决策日}]。period 用一致且不重叠的周期标识，available 为扣除请假等后可投入的总人日，days 为本期所需人日。每项唯一编号，逐人逐期列出全部承诺和新增，候选另算。未知人日省略，决策日仅填已有依据的日期。比较延期、缩范围与支援代价，不擅改原计划。',
    'usage 分别测算互斥 modes:[{id,instances,days,dailyPoints,selected?,windows?:[[开始,结束,实例数]],continuity?:daily|instance|task,quote?:{basis:point|instanceMonth,price,reserved?,months?,minimum?}}]。实例数、整天数和点率独立给出。可填 rules:{replay?,retry?,crossDayRetry?}，值为已确认的同事件重放、同日重试、跨日重试各自追加点数，未知不填。',
    'sample 用 rows:[{id,key,missing:[字段名],actualGroup?,actualMissing?:[字段名]}] 复算标注样本，actualGroup 是实测分组号。可填 minutes、queries 计算每百条指标。',
    'acceptance 用 checks:[{id,expected}] 和 records?:[{id,ref,environment,observed}] 按编号逐行比对，ref 填可定位的实测记录，不传流程描述。可填 stage:pilot|release，gates:{对象名:记录号}。试点核对必填字段、去重键、冲突取值、规则版本、研发验证，发布核对范围、测试、物料审核。若需留存，传 retention:true、gates 内的留存规则与留存验证，例外审批另列。',
    'workflow 可传 publish:[{state:pending|rejected|approved,batch,ref,published:boolean,reviewer?}]、release:{instanceStatus:stopped,containerId,inventoryId,resourceStatus:released,ref}、download:{before,stopped,released,after,batch,downloadBatch,digest,downloadDigest,ref}、invalidFormat:{fieldsComplete:true,formatValid:false,message,validBatch:false,resubmit,ref}。',
    'weekly 传 start,end,asOf 和 items:[{text,date,own:boolean,confirmed:boolean,ref}]。缺归属或缺记录留在候选。'
].join('\n');
const fail = (field, reason)=>{
    throw new OfficeError('OFFICE_ARGUMENT', 'spec.' + field + ' ' + reason);
};
const row = (v, field)=>v && typeof v === 'object' && !Array.isArray(v) ? v : fail(field, '请填写对象。');
const text = (v)=>typeof v === 'string' ? v.trim() : '';
const provided = (v)=>!!text(v) && !/^(?:无|—|-|N\/A|TBD|未知|暂无)$|待(?:核|定|确认|补|验证)|未(?:提供|确认|开展|核实|验证)/iu.test(text(v));
const usableProof = (v)=>provided(v) && !/无(?:依据|记录|证据|凭据|来源|原件)|没有依据|作废|失效|撤回|撤销|驳回|否决|无效|未通过|不通过|未批准|不予|已过期|已取消|尚无|待审批|审批中|已废止|\b(?:expired|revoked|withdrawn|rejected)\b/iu.test(text(v).normalize('NFKC'));
const located = (v)=>usableProof(v) && /(?:(?:[A-Z][A-Z0-9_./#:-]*|记录|报告|日志|决议|测试|纪要|用例|实测|版本|证据|审批|编号|登记|验证|清单|规则|附件)[\s#：:.\-]*\d|\d+页|\.(?:txt|pdf|xlsx?|docx?|pptx?|csv|log)\b|https?:\/\/\S+|《[^》]+》)/iu.test(text(v));
function list(v, key, max = 200, optional = false) {
    if (optional && v === undefined) return [];
    if (!Array.isArray(v) || !optional && !v.length || v.length > max) return fail(key, '请提供' + (optional ? '0' : '1') + ' 至 ' + max + ' 项。');
    return v;
}
function records(v, key, max = 200, optional = false) {
    const ids = new Set();
    return list(v, key, max, optional).map((raw, i)=>{
        const item = row(raw, key + '[' + i + ']'), id = text(item.id);
        if (!id || id.length > 100 || ids.has(id)) fail(key + '[' + i + '].id', '请填写本清单内唯一编号。');
        ids.add(id);
        return {
            ...item,
            id
        };
    });
}
function number(v, key, integer = false) {
    if (v == null) return null;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1e9 || integer && !Number.isInteger(v)) return fail(key, '请填写非负' + (integer ? '整数' : '数') + '或省略未知值。');
    return v;
}
function timestamp(v) {
    const s = text(v);
    if (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/u.test(s) || !validDay(s.slice(0, 10))) return NaN;
    return Date.parse(s);
}
function validDay(v) {
    const s = text(v);
    return /^\d{4}-\d\d-\d\d$/u.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
}
function maxOverlap(raw, key) {
    if (raw === undefined) return null;
    const events = [];
    for (const [i, span] of list(raw, key, 1000).entries()){
        const label = key + '[' + i + ']';
        if (!Array.isArray(span) || span.length !== 3) return fail(label, '请填 [开始时间,结束时间,实例数]。');
        const start = timestamp(span[0]), end = timestamp(span[1]), n = number(span[2], label + '[2]', true);
        if (!(start < end) || !n) return fail(label, '起止时间需含时区、结束晚于开始，实例数为正整数。');
        events.push([
            start,
            n
        ], [
            end,
            -n
        ]);
    }
    let peak = 0, running = 0;
    for (const [, delta] of events.sort(([a, x], [b, y])=>a - b || x - y))peak = Math.max(peak, running += delta);
    return peak;
}
function checked(n, field) {
    if (!Number.isFinite(n) || n > Number.MAX_SAFE_INTEGER) return fail(field, '计算结果超出可靠数值范围，请拆分核算。');
    return Number(n.toFixed(10));
}
function usage(spec) {
    const rules = row(spec.rules ?? {}, 'rules');
    const modes = records(spec.modes, 'modes', 20).map((m, i)=>{
        const path = 'modes[' + i + '].';
        const count = number(m.instances, path + 'instances', true), days = number(m.days, path + 'days'), rate = number(m.dailyPoints, path + 'dailyPoints');
        const points = count !== null && days !== null && Number.isInteger(days) && rate !== null ? checked(count * days * rate, path + 'dailyPoints') : null;
        const peak = maxOverlap(m.windows, path + 'windows');
        if (peak !== null && count !== null && peak > count) fail(path + 'windows', '峰值大于实例总数，请核实重叠窗口。');
        if (m.selected !== undefined && typeof m.selected !== 'boolean') fail(path + 'selected', '请填 true 或 false。');
        const q = row(m.quote ?? {}, path + 'quote');
        const price = number(q.price, path + 'quote.price'), reserved = number(q.reserved, path + 'quote.reserved', true), months = number(q.months, path + 'quote.months', true);
        if (q.basis !== undefined && ![
            'point',
            'instanceMonth'
        ].includes(text(q.basis))) fail(path + 'quote.basis', '请使用 point 或 instanceMonth。');
        const base = q.basis === 'point' ? points : q.basis === 'instanceMonth' && reserved !== null && months !== null ? reserved * months : null;
        const subtotal = base !== null && price !== null ? checked(base * price, path + 'quote') : null;
        const minimum = number(q.minimum, path + 'quote.minimum');
        const amount = subtotal === null ? null : minimum === null ? subtotal : Math.max(subtotal, minimum);
        const expected = (kind)=>{
            const extra = number(rules[kind], 'rules.' + kind);
            return points === null || extra === null ? null : checked(points + extra, 'rules.' + kind);
        };
        const continuity = m.continuity === 'task' ? '核实单任务保活和状态连续' : m.continuity === 'instance' ? '核实同一实例和状态连续' : m.continuity === 'daily' ? '仅核实每天可用，不假定长任务' : '待明确是否要求同一实例、同一任务及状态连续';
        return {
            id: m.id,
            selected: m.selected === true,
            points,
            peak,
            continuity,
            basis: q.basis ?? null,
            base,
            price,
            minimum,
            subtotal,
            amount,
            expected: {
                baseline: points,
                replay: expected('replay'),
                retry: expected('retry'),
                crossDayRetry: expected('crossDayRetry')
            }
        };
    });
    const selection = modes.filter((m)=>m.selected);
    if (selection.length > 1) fail('modes[].selected', '互斥方式只能选一个，不能合计。');
    return {
        modes,
        selected: selection[0]?.id ?? null,
        selectedAmount: selection[0]?.amount ?? null,
        selectedPoints: selection[0]?.points ?? null,
        scope: '分方式估算，未设上限。金额按已给单价和最低消费测算，最低消费为空时仅为小计。峰值仅按所给窗口重叠数计算，配额另核。空值表示待核实，重试规则未定时只记录事件与实扣差异。'
    };
}
function sample(spec) {
    const rows = records(spec.rows, 'rows', 500);
    const groups = new Map(), observed = new Map();
    const missing = [];
    const missingErrors = [];
    const fields = (v, key)=>[
            ...new Set(list(v, key, 60, true).map((f)=>text(f) || fail(key, '请逐个填写字段名称。')))
        ].sort();
    let complete = true, groupsComplete = true;
    for (const [i, r] of rows.entries()){
        if (!provided(r.key) || !Array.isArray(r.missing)) fail('rows[' + i + ']', '请给出标注分组键和缺项清单，无缺项填 []。');
        const key = text(r.key), g = groups.get(key) ?? [];
        g.push(r.id);
        groups.set(key, g);
        const expected = fields(r.missing, 'rows[' + i + '].missing');
        if (expected.length) missing.push({
            id: r.id,
            fields: expected
        });
        if (r.actualMissing === undefined) complete = false;
        else {
            const actual = fields(r.actualMissing, 'rows[' + i + '].actualMissing');
            const missed = expected.filter((k)=>!actual.includes(k)), extra = actual.filter((k)=>!expected.includes(k));
            if (missed.length || extra.length) missingErrors.push({
                id: r.id,
                missed,
                extra
            });
        }
        if (!provided(r.actualGroup)) groupsComplete = false;
        else {
            const label = text(r.actualGroup), a = observed.get(label) ?? [];
            a.push(r.id);
            observed.set(label, a);
        }
    }
    const groupById = (groups)=>new Map([
            ...groups.values()
        ].flatMap((ids, i)=>ids.map((id)=>[
                    id,
                    i
                ])));
    const conflicts = (source, target)=>{
        const labels = groupById(target);
        return [
            ...source.values()
        ].filter((ids)=>new Set(ids.map((id)=>labels.get(id))).size > 1);
    };
    const per100 = (value, key)=>{
        const n = number(value, key, key === 'queries');
        return n === null ? null : checked(n * 100 / rows.length, key);
    };
    return {
        sourceCount: rows.length,
        retained: groups.size,
        sourceGroups: [
            ...groups.values()
        ],
        missing,
        sampleMissingRate: missing.length / rows.length,
        minutesPer100: per100(spec.minutes, 'minutes'),
        queriesPer100: per100(spec.queries, 'queries'),
        grouping: groupsComplete ? {
            missed: conflicts(groups, observed),
            incorrect: conflicts(observed, groups)
        } : null,
        fieldErrors: complete ? missingErrors : null,
        scope: '分组和缺项各自对照标注，空值表示未提供完整实测。缺项率为样本特征，效果按同类样本每百条耗时、回问轮次比较。'
    };
}
export function assetReviewRecord(value) {
    const v = value.normalize('NFKC').trim();
    if (!provided(v) || /未|不通过|不予|不合格|无效|作废|失效|否决|驳回|退回|拒绝|撤回|取消|失败|待审|审核中|评审中|拟通过|尚无|缺少|无记录|不存在/u.test(v)) return false;
    if (/(?:^|[^a-z0-9])(?:TR|TC|UAT|TEST|PRD|REQ)[\s_:#.-]*\d|需求说明|需求文档|流程说明|测试报告|测试记录/iu.test(v)) return false;
    if (/https?:\/\/[^/\s]+\/\S+/iu.test(v)) return true;
    if (/(?:审核|审批|评审|审查|审定|签核|核准|审签|批准|会签)/u.test(v) && (located(v) || /(?:记录|报告|意见|审核|审批|复核|评审|单|编号|审查)[\s:号#.-]*\d/u.test(v))) return true;
    return /(?:^|[^a-z0-9])(?:AR|AUDIT|APPROVAL|REVIEW|APR|MAT)[\s_:#.-]*(?:[A-Z]+[-_])?\d+(?![A-Z0-9])/iu.test(v);
}
function acceptance(spec) {
    const checks = records(spec.checks, 'checks');
    const logs = records(spec.records, 'records', 200, true);
    const byId = new Map(logs.map((r)=>[
            r.id,
            r
        ]));
    const results = checks.map((c)=>{
        const log = byId.get(c.id);
        const evidence = log && usableProof(log.ref) && testRecord(text(log.ref)) && [
            log.environment,
            log.observed,
            c.expected
        ].every((v)=>provided(v) && acceptanceValue(text(v)));
        const normalize = (v)=>text(v).replace(/[。.]$/u, '').trim();
        const a = normalize(c.expected), b = normalize(log?.observed);
        const markers = (s)=>s.match(/(?:\d+(?:\.\d+)?(?:%|毫秒|秒|次|分钟|小时|天|周|月|年|万元|元|笔|台|件|个|条|毫升|千克|公斤|米|GB|MB|KB)?|[一二三四五六七八九十百两]+(?:次|笔|条|件)|[<>≥≤=]|至少|最多|高于|低于|超过|小于|大于|未|无|不|禁止|失败|拒绝|超时|错误)/gu)?.join('|') ?? '';
        const status = !evidence ? '待验证' : a === b ? '记录相符' : markers(a) !== markers(b) ? '记录不符' : '文字差异待复核';
        return {
            id: c.id,
            expected: text(c.expected),
            observed: text(log?.observed),
            status,
            ref: text(log?.ref),
            environment: text(log?.environment)
        };
    });
    if (spec.stage !== undefined && ![
        'pilot',
        'release'
    ].includes(text(spec.stage))) fail('stage', '请填 pilot 或 release。');
    const gates = row(spec.gates ?? {}, 'gates');
    const required = spec.stage === 'release' ? [
        '范围',
        '测试',
        '物料审核'
    ] : spec.stage === 'pilot' ? [
        '必填字段',
        '去重键',
        '冲突取值',
        '规则版本',
        '研发验证'
    ] : [];
    if (spec.retention === true) required.push('留存规则', '留存验证');
    const gaps = required.filter((name)=>{
        if (!usableProof(gates[name])) return true;
        if (name === '物料审核') return !assetReviewRecord(text(gates[name]));
        if ([
            '测试',
            '研发验证',
            '留存验证'
        ].includes(name)) return !testRecord(text(gates[name]));
        return !located(gates[name]);
    });
    const unresolved = results.filter((r)=>r.status !== '记录相符').map((r)=>r.id);
    const open = gaps.length > 0 || unresolved.length > 0;
    return {
        results,
        gaps,
        unresolved,
        unmatched: logs.filter((r)=>!checks.some((c)=>c.id === r.id)).map((r)=>r.id),
        ...spec.retention === true ? {
            retention: {
                rule: text(gates.留存规则),
                test: text(gates.留存验证),
                exception: text(gates.例外审批) || '未提供'
            }
        } : {},
        decision: open ? spec.stage === 'release' ? '无法判断是否具备放行条件' : '仍有未通过或待验证事项' : '所给记录与预期一致，待有权人员复核',
        scope: '仅逐项比对记录定位、环境、预期和实测文本，未验证凭据真伪。不同环境、版本、方案或批次用独立编号。规则决议不能代替发布批准。'
    };
}
function workflow(spec) {
    const logs = list(spec.publish, 'publish', 3, true).map((r, i)=>row(r, 'publish[' + i + ']'));
    if (logs.some((r)=>![
            'pending',
            'rejected',
            'approved'
        ].includes(text(r.state))) || new Set(logs.map((r)=>r.state)).size !== logs.length) fail('publish', '请按 pending、rejected、approved 各提供至多一条记录。');
    const batches = new Set(logs.map((r)=>text(r.batch)));
    const publish = [
        'pending',
        'rejected',
        'approved'
    ].map((state)=>{
        const r = logs.find((r)=>r.state === state), expected = state === 'approved';
        const ok = r && batches.size === 1 && provided(r.batch) && located(r.ref) && typeof r.published === 'boolean' && (!expected || provided(r.reviewer));
        return {
            state,
            expected,
            ref: text(r?.ref),
            status: !ok ? '待验证' : r.published === expected ? '记录相符' : '记录不符'
        };
    });
    const s = row(spec.release ?? {}, 'release'), d = row(spec.download ?? {}, 'download'), bad = row(spec.invalidFormat ?? {}, 'invalidFormat');
    const release = located(s.ref) && provided(s.containerId) && provided(s.inventoryId) && provided(s.instanceStatus) && provided(s.resourceStatus) ? s.instanceStatus === 'stopped' && s.containerId === s.inventoryId && s.resourceStatus === 'released' ? '记录相符' : '记录不符' : '待验证';
    const times = [
        d.before,
        d.stopped,
        d.released,
        d.after
    ].map(timestamp);
    const download = located(d.ref) && [
        d.batch,
        d.downloadBatch,
        d.digest,
        d.downloadDigest
    ].every(provided) && times.every(Number.isFinite) ? times[0] < times[1] && times[1] <= times[2] && times[2] < times[3] && d.batch === d.downloadBatch && d.digest === d.downloadDigest ? '本次下载记录相符' : '记录不符' : '待验证';
    const format = located(bad.ref) && bad.fieldsComplete === true && bad.formatValid === false && typeof bad.validBatch === 'boolean' ? !bad.validBatch && provided(bad.message) && provided(bad.resubmit) ? '记录相符' : '记录不符' : '待验证';
    return {
        publish,
        release,
        download,
        format,
        scope: '只核对所给记录。未复核、驳回均不可发布，补正、重提权限与处理人按已确认规则。一次下载不能证明长期留存。'
    };
}
function weekly(spec) {
    const start = text(spec.start), end = text(spec.end), asOf = text(spec.asOf);
    if (![
        start,
        end,
        asOf
    ].every(validDay) || end < start) fail('start/end/asOf', '请填写有效日期，结束不能早于开始。');
    const items = list(spec.items, 'items').map((entry, i)=>{
        const r = row(entry, 'items[' + i + ']');
        if (!text(r.text)) fail('items[' + i + '].text', '请填写具体进展。');
        const date = text(r.date);
        const statement = text(r.text).trim();
        const plan = /^(?:(?:我|本人|本周|团队)\s*)?(?:(?:下周|下月|下季度|明年|下一步|后续|明日|明天)(?:计划|拟|将|预计|准备|开展|安排|组织|整理|提交|[：:])|计划(?:于|在|将|开展|整理|完成|启动|提交)|预计(?:将|于|在|下)|拟(?:于|在|开展|提交|组织|安排|完成))/u.test(statement) && !/^[^，。；]{0,18}(?:已完成|已编制|已拟定|已提交|已确定|已明确|已获批|已下发|已整理)/u.test(statement);
        const reason = !validDay(date) ? '日期待核' : date < start || date > end ? '不在本期' : date > asOf ? '晚于截止日，仅作计划' : r.own !== true ? '非本人或归属待核' : r.confirmed !== true || !usableProof(r.ref) ? '本期进展缺依据' : plan ? '计划事项，不计入本期成果' : '';
        return {
            text: text(r.text),
            date,
            ref: text(r.ref),
            reason
        };
    });
    return {
        included: items.filter((i)=>!i.reason),
        reference: items.filter((i)=>i.reason)
    };
}
export function reviewScenarios(value) {
    const spec = row(value, 'kind');
    if (JSON.stringify(value).length > 80000) fail('kind', '输入超过 8 万字符，请按案例拆分。');
    switch(spec.kind){
        case 'capacity':
            return reviewCapacity(spec);
        case 'usage':
            return usage(spec);
        case 'sample':
            return sample(spec);
        case 'acceptance':
            return acceptance(spec);
        case 'workflow':
            return workflow(spec);
        case 'weekly':
            return weekly(spec);
        default:
            return fail('kind', '请用 capacity、usage、sample、acceptance、workflow 或 weekly。');
    }
}
