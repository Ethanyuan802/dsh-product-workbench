import { reportStructure, editorialAside, changedTestScope } from './report-structure.js';
import { scopeChecks, timingProof, lostDocumentScope } from './review-scope.js';
import { milestoneScope } from './milestone-scope.js';
import { sourceStageChecks, changedScope, expandsStage } from './stage-evidence.js';
import { createHash } from 'node:crypto';
import { omitPersonalCauses, privateReportText, personalCause } from './report-privacy.js';
import { actionCases, actionBrief } from './action-review.js';
import { cleanSummary, clarifyDirection } from './report-phrasing.js';
import { timeComparisons, restoreTimeResult } from './time-result.js';
import { restoreRuleUnit } from './rule-unit.js';
import { sourceNote } from './scope-note.js';
import { restoreHeadings } from './weekly-heading.js';
import { metricKeys } from './verified-metric.js';
import { restorePlan } from './unsupported-state.js';
import { historicalRequest, planPeriods, trimRepetition, reportingPeriods } from './short-report.js';
import { pairedResult } from './paired-result.js';
import { optionalShare } from './uncertain-share.js';
import { quoteShares, normalizeQuotation } from './quote-share.js';
import { growthChecks } from './growth.js';
import { sourceSignals } from './editor-context.js';
import { protectReportFacts, restoresQualifier } from './editor-guard.js';
import { editorBrief, editorFactPass, editorBusinessPass } from './editor-brief.js';
import { runEditorModel } from './editor-model.js';
import { inspectFile } from './quality-files.js';
import { OfficeError, readInput } from './runtime.js';
const digest = (text)=>createHash('sha256').update(text).digest('hex');
const plain = (v)=>!!v && !Array.isArray(v) && typeof v === 'object';
const clean = (v, n)=>typeof v === 'string' ? v.trim().replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, n) : '';
const canon = (text)=>text.normalize('NFKC').replace(/\s+/gu, '');
const protocol = [
    'request为意图，evidence为本轮可核原件，charts只用于对照。targets每个id对应一个文本项，max为字数上限。先核对主要数字、状态、范围和证据，再改标题及表达。只提出最重要的修改，最多8处，重点原文对照仅为检索线索，须回查上下文。表格先横读整行，逐列对准对象及范围。每处替换完整且不超限。原位保留数字、单位、口径、主语、限定词。仅将无法原位修复的重大事实或结构问题标明未决。禁止臆测新数据或将拟议改为已完成。',
    '只输出下述短行，不要 Markdown、JSON、说明或分析。每处改写占一行：E|数字id|简短理由|完整替换文字。确需业务方核对的问题另写：U|未决问题。id不可重复，理由不超22字，不能含分隔符。最后必须另起一行输出 END|改写行数|未决行数，用实际阿拉伯数字填行数。若无须修改或核对，只输出 END|0|0。'
].join('\n');
export function eligibleSources(request, attachments, selected) {
    const approved = new Map();
    const omit = /忽略(?:本次|所有)?附件|不(?:要|用)(?:参考|读取|使用)?附件|不读附件|ignore (?:all |the )?attachments?/iu.test(request);
    if (!omit) for (const path of attachments)approved.set(path, undefined);
    if (/仅引用以下工作区相对路径指定的文件|only this input, attachments and the listed workspace-relative files/iu.test(request)) {
        try {
            const rows = JSON.parse(request.trim().split('\n').at(-1));
            if (Array.isArray(rows)) {
                for (const row of rows)if (plain(row) && typeof row.path === 'string' && typeof row.version === 'string' && row.version.trim() && !/^[/\\]|^[a-z]:|[\p{Cc}]/iu.test(row.path) && !row.path.split(/[/\\]/u).some((part)=>!part || part === '.' || part === '..')) approved.set(row.path, row.version);
            }
        } catch  {}
    }
    const requested = Array.isArray(selected) ? selected : [];
    const result = new Map();
    for (const path of requested)if (typeof path === 'string' && approved.has(path)) result.set(path, approved.get(path));
    if (!result.size && approved.size === 1 && !requested.length) return approved;
    return result;
}
async function evidenceFor(ctx, exec, config, selected) {
    const input = {
        request: '',
        evidence: [],
        unread: 0,
        partial: false
    };
    const files = [];
    if (!exec.agent) return input;
    const store = ctx.get('attachments');
    const messages = exec.agent.session.deriveMessages();
    const last = messages.findLast((m)=>m.role === 'user' && m.source.kind === 'user');
    if (last?.role === 'user') for (const b of last.content){
        if (b.type === 'text') input.request += b.text + '\n';
        if (b.type === 'file' && store) try {
            const hp = store.fileHostPath(b.attachment);
            const mapped = hp && ctx.fs.processPathFromHostPath(hp);
            if (mapped) files.push(mapped);
        } catch  {
            input.unread++;
        }
    }
    const candidates = eligibleSources(input.request, files, selected);
    if (Array.isArray(selected)) input.unread += Math.max(0, new Set(selected).size - candidates.size);
    input.request = input.request.trim().split(/\n\n(?:除本次输入和附件外|Use only this input, attachments)/u)[0].slice(0, 1800);
    let available = 24000;
    for (const [path, version] of candidates){
        if (typeof path !== 'string' || !/[.](docx|pptx|xlsx|pdf)$/iu.test(path) || input.evidence.length >= 4 || available <= 0) {
            input.unread++;
            continue;
        }
        try {
            const data = await readInput(ctx, exec, path, config, version);
            const source = await inspectFile({
                path
            }, data, exec.signal);
            const text = source.positions.filter((p)=>!p.location.includes('·备注')).map((p)=>'[' + p.location + '] ' + p.text).join('\n');
            if (!text.trim()) {
                input.unread++;
                continue;
            }
            const partial = text.length > available;
            input.evidence.push({
                digest: source.version,
                content: omitPersonalCauses(text.slice(0, available)),
                partial
            });
            available -= text.length;
            input.partial ||= partial;
        } catch  {
            exec.signal.throwIfAborted();
            input.unread++;
        }
    }
    return input;
}
export function bindTargets(data, limits = {}) {
    const targets = [], setters = [];
    function walk(node, where, group, parentType = '', flowBody = false) {
        if (!plain(node) && !Array.isArray(node)) return;
        const type = plain(node) && typeof node.type === 'string' ? node.type : parentType;
        if (type === 'flow' && plain(node) && typeof node.body === 'string') flowBody = !!node.body.trim();
        for (const [k, value] of Object.entries(node)){
            if (where === 'deck' && k === 'title') continue;
            if ([
                'type',
                'layout',
                'themeId',
                'path',
                'image',
                'formula',
                'result',
                'chart',
                'templateId',
                'outputName'
            ].includes(k)) continue;
            const field = where + '.' + k;
            if (typeof value === 'object') walk(value, field, group, type, flowBody);
            else if (typeof value === 'string' && value.trim()) {
                let max = group === 'fields' ? limits[k] ?? value.length : group === 'headings' ? 28 : group === 'labels' ? 12 : k === 'title' ? 28 : k === 'body' ? type === 'chart-with-insights' ? 52 : type === 'table' || type === 'flow' ? 90 : 120 : k === 'actor' ? 8 : k === 'action' ? flowBody ? 40 : 20 : k === 'exception' ? flowBody ? 65 : 42 : where.endsWith('.columns') ? 16 : where.includes('.rows.') ? 48 : where.endsWith('.points') ? 60 : where.endsWith('.items') || where.endsWith('.insights') || type === 'closing' ? 36 : k === 'note' ? type === 'table' ? 100 : 46 : 42;
                if (!Number.isInteger(max) || max < 1) max = value.length;
                targets.push({
                    id: targets.length + 1,
                    field,
                    max,
                    text: value
                });
                setters.push((s)=>{
                    node[k] = s;
                });
            }
        }
    }
    for (const group of [
        'deck',
        'fields',
        'headings',
        'labels',
        'lead',
        'flow',
        'illustrations'
    ])walk(data[group], group, group);
    return {
        targets,
        setters
    };
}
export function parseLines(value) {
    const lines = value.trim().split(/\r?\n/u).map((l)=>l.trim()).filter(Boolean);
    const tail = /^END\s*[|｜]\s*(\d{1,2})\s*[|｜]\s*(\d{1,2})$/u.exec(lines.pop() ?? '');
    if (!tail || lines.length > 22 || Number(tail[1]) > 12 || Number(tail[2]) > 10) return;
    const ids = new Set(), edits = [], unresolved = [];
    for (const row of lines){
        const entry = /^E\s*[|｜]\s*(\d{1,4})\s*[|｜]\s*([^|｜]+)[|｜](.+)$/u.exec(row);
        if (entry) {
            const id = Number(entry[1]), reason = clean(entry[2], 65), replacement = entry[3].trim();
            if (!id || ids.has(id) || !reason || !replacement) return;
            ids.add(id);
            edits.push({
                id,
                reason,
                replacement
            });
        } else {
            const u = /^U\s*[|｜](.+)$/u.exec(row);
            const problem = clean(u?.[1], 140);
            if (!problem) return;
            unresolved.push(problem);
        }
    }
    if (Number(tail[1]) === edits.length && Number(tail[2]) === unresolved.length) return {
        edits,
        unresolved
    };
}
export function parseEditorial(value) {
    try {
        const lineResult = parseLines(value.trim().replace(/^```(?:text|txt)?\s*/iu, '').replace(/\s*```$/u, ''));
        if (lineResult) return lineResult;
        const data = JSON.parse(value.trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, ''));
        if (!plain(data) || !Array.isArray(data.edits) || data.edits.length > 250 || !Array.isArray(data.unresolved) || !data.unresolved.every((s)=>typeof s === 'string')) return;
        if (!data.edits.every((v)=>plain(v) && Number.isSafeInteger(v.id) && typeof v.replacement === 'string' && typeof v.reason === 'string' && v.reason.trim())) return;
        return {
            edits: data.edits,
            unresolved: data.unresolved.map((s)=>clean(s, 120)).filter(Boolean).slice(0, 6)
        };
    } catch  {
        return;
    }
}
const units = (s)=>s.normalize('NFKC').match(/\d+(?:[.,]\d+)*(?:%|亿|万元|万|元|家|户|人|省|台|项|个|倍|日|月|年|次|小时|分钟|秒)?/gu) ?? [];
function guard(before, s, evidence) {
    if (!s || s.length > before.max || /[\p{Cc}\p{Cf}\p{Cs}]|https?:\/\/|\[\[|\{\{|^#|\*\*/iu.test(s)) return false;
    const old = units(before.text);
    if (units(s).some((n)=>!old.includes(n) && !evidence.has(n))) return false;
    if (/(?:未通过|未完成|未上线|拟上线|预计|尚未|待验收|计划|拟开展)/u.test(before.text) && /已(?:完成|上线|验收|通过|实现|开展)/u.test(s) && !/(?:未|拟|预计|待|计划)/u.test(s)) return false;
    if (/^(?:“[^”]+”|「[^」]+」|(?:客户原话|用户原话|引文|需求原话)[：:].*)$/u.test(before.text)) return false;
    return true;
}
export function polishLabels(draft, request, validate) {
    if (!plain(draft.deck) || !Array.isArray(draft.deck.slides) || /原话|引语|采访|访谈|口播|问答|设问|答辩|逐字|保留|照录|不改|仅排版|只排版/u.test(request)) return [];
    const notes = [];
    for (const [index, slide] of draft.deck.slides.entries()){
        if (!plain(slide) || slide.type === 'cover') continue;
        for (const msg of trimRepetition(slide, ()=>validate(draft)))notes.push('第' + (index + 1) + '页' + msg);
        if (slide.type === 'chart-with-insights' && typeof slide.body === 'string') {
            const old = slide.body;
            slide.body = old.replace(/数据来自((?:近期|本月|本周|本期|上月|上周)?运营)数据统计/gu, '数据来自$1统计').replace(/(占比|构成|分布|结果)如下[。；：:]?$/u, '$1见图。');
            if (slide.body !== old) try {
                validate(draft);
                notes.push('第' + (index + 1) + '页整理图下说明');
            } catch  {
                slide.body = old;
            }
        }
        if (slide.type === 'table' && Array.isArray(slide.columns)) {
            const labels = new Map([
                [
                    '客户得到什么',
                    '客户收益'
                ],
                [
                    '用户得到什么',
                    '用户收益'
                ],
                [
                    '做了什么',
                    '工作进展'
                ],
                [
                    '怎么做',
                    '具体措施'
                ],
                [
                    '如何解决',
                    '解决措施'
                ],
                [
                    '解决什么问题',
                    '主要问题'
                ],
                [
                    '有什么用',
                    '实际作用'
                ],
                [
                    '效果如何',
                    '实施效果'
                ],
                [
                    '用于什么判断',
                    '判断依据与用途'
                ],
                [
                    '接下来做什么',
                    '下一步工作'
                ],
                [
                    '下一步怎么做',
                    '后续安排'
                ]
            ]);
            const cols = slide.columns;
            for (const [i, line] of cols.entries()){
                if (typeof line !== 'string') continue;
                const term = labels.get(line.trim().replace(/[?？]$/u, ''));
                if (!term || cols.includes(term)) continue;
                cols[i] = term;
                try {
                    validate(draft);
                    notes.push('第' + (index + 1) + '页将问句表头改为业务名称');
                } catch  {
                    cols[i] = line;
                }
            }
            const note = slide.note;
            if (typeof note === 'string' && note.length >= 8 && Array.isArray(slide.rows) && [
                slide.title,
                ...slide.rows.flat()
            ].some((v)=>typeof v === 'string' && canon(v) === canon(note))) {
                delete slide.note;
                try {
                    validate(draft);
                    notes.push('第' + (index + 1) + '页删除与表内文字完全相同的附注');
                } catch  {
                    slide.note = note;
                }
            }
        }
        if (slide.type === 'table' && Array.isArray(slide.columns) && slide.columns.length >= 3 && Array.isArray(slide.rows)) {
            const cols = slide.columns, rows = slide.rows;
            const last = cols.length - 1;
            if (/状态|完成情况|阶段判断/u.test(String(cols[last])) && rows.length && rows.every((row)=>{
                if (!Array.isArray(row) || row.length !== cols.length) return false;
                const m = /^已(联调|复验|测试|验收|验证|上线|交付|发布|开通|部署|适配|接入|投产)[。]?$/u.exec(String(row[last]));
                if (!m) return false;
                const same = row.slice(1, last).join('。');
                return !/未|待|拟|计划|尚|不|将|预计|建议|需|目标|暂|仅完成部分/u.test(same) && new RegExp('(?:已|完成)[^。；，]{0,25}' + m[1], 'u').test(same);
            })) {
                slide.columns = cols.slice(0, last);
                slide.rows = rows.map((row)=>row.slice(0, last));
                try {
                    validate(draft);
                    notes.push('第' + (index + 1) + '页合并与办理结果逐行重复的状态列');
                } catch  {
                    slide.columns = cols;
                    slide.rows = rows;
                }
            }
        }
        for (const group of [
            'bullets',
            'insights',
            'nextSteps'
        ]){
            const list = slide[group];
            if (!Array.isArray(list)) continue;
            for (const [i, line] of list.entries()){
                if (typeof line !== 'string') continue;
                const updated = line.replace(/^(?:解决什么(?:问题)?|怎么解决|怎么做|怎么干|做了什么|有什么用|干到哪(?:儿)?了|效果如何|为什么要做|如何解决|为谁解决|带来什么|下一步怎么做|用户得到什么|客户得到什么|目前成效|主要成效)[：:？?]\s*/u, '');
                if (updated === line || updated.trim().length < 7 || /^(?:[“「‘"']|因此|所以|由此|据此)/u.test(updated)) continue;
                list[i] = updated;
                try {
                    validate(draft);
                    notes.push('第' + (index + 1) + '页去除编稿提示，保留完整陈述');
                } catch  {
                    list[i] = line;
                }
            }
        }
    }
    return notes;
}
export function reviewHints(targets, evidence) {
    const norm = (s)=>canon(s).replace(/[^\p{L}\p{N}]/gu, '');
    const phrases = (s)=>new Set(Array.from({
            length: Math.max(0, s.length - 2)
        }, (_, i)=>s.slice(i, i + 3)));
    const seen = new Map();
    const overlaps = [];
    for (const t of targets){
        const k = t.field.match(/^(deck\.slides\.\d+|illustrations\.\d+|flow|lead)\./u)?.[1];
        if (!k) continue;
        const s = norm(t.text);
        if (s.length < 8) continue;
        const grams = phrases(s), prev = seen.get(k) ?? [];
        for (const p of prev){
            const n = [
                ...grams
            ].filter((g)=>p.grams.has(g)).length;
            if (n >= 5 && n / Math.min(grams.size, p.grams.size) >= .52) overlaps.push([
                p.target.id,
                t.id
            ]);
        }
        prev.push({
            target: t,
            grams
        });
        seen.set(k, prev);
    }
    const boundaries = [], why = [], latest = [], basis = [];
    for (const doc of evidence)for (const sentence of doc.content.split(/[。！？\n]/u)){
        const val = sentence.trim();
        if (!val || val.length > 280) continue;
        if (/转入|转为|已进入|转向|仍待|尚未|截至|当前重点|下一步重点|待[专实]|现阶段/u.test(val)) latest.push(val);
        if (/预测|测算|基数|估算|按.*计[算收]|以.*为依据/u.test(val)) basis.push(val);
        if (/成功|失败|无法|未能|只有|方可|才可|前提|需同时|除非|不适用|仅限|按需/u.test(val)) boundaries.push(val);
        else if (/以便|便于|用于|从而|使得|避免|据此|支撑|有助于|导致|防止|因此/u.test(val)) why.push(val);
    }
    return {
        汇报结构核对: reportStructure(targets),
        资料范围核查: scopeChecks(targets, evidence),
        季度节点核查: milestoneScope(targets, evidence),
        分项状态对照: sourceStageChecks(targets, evidence),
        原件的用时变化与实际做法: evidence.flatMap((e)=>timeComparisons(e.content)),
        分期原文协调事项: evidence.flatMap((e)=>reportingPeriods(e.content)),
        阶段转换及待验原句: latest.slice(0, 7),
        测算假设与依据: basis.slice(0, 5),
        报价分项占比复核: quoteShares(evidence),
        收入同比复核: growthChecks(evidence),
        重点原文对照: sourceSignals(targets, evidence),
        疑似同页复述需结合上下文判断: overlaps.slice(0, 12),
        原件中须区分的条件及结果: boundaries.slice(0, 10),
        原件中应保留的因果及用途: why.slice(0, 8)
    };
}
export function pageGroups(targets) {
    const pages = new Map();
    for (const t of targets){
        const slice = t.field.match(/^(deck\.slides\.\d+|illustrations\.\d+|lead|flow)\./u)?.[1] ?? t.field;
        const page = pages.get(slice) ?? [];
        page.push(t);
        pages.set(slice, page);
    }
    const groups = [];
    let current = [];
    for (const page of pages.values()){
        if (current.length && current.length + page.length > 65) {
            groups.push(current);
            current = [];
        }
        current.push(...page);
    }
    if (current.length) groups.push(current);
    return groups;
}
async function sectionReview(targets, input, context, review, system, notes) {
    const sections = pageGroups(targets);
    const outline = targets.filter((t)=>/\.title$|^headings\./u.test(t.field)).map((t)=>t.text);
    const outputs = [];
    const items = [];
    const receipts = [];
    let attempts = 0;
    async function check(part, i) {
        const ids = new Set(part.map((t)=>t.id));
        const text = JSON.stringify({
            ...input,
            ...context,
            outline,
            targets: part,
            checks: reviewHints(part, input.evidence)
        });
        const brief = system + '\n本次分段审核第' + (i + 1) + '段，共' + sections.length + '段。outline 为全篇标题。只审 targets 内的编号，保留全稿原编号，不从1重排。核对上下文，但不评价本段外的遗漏。限改四处，按事实风险排序。';
        for(let attempt = 0; attempt < 2; attempt++){
            if (attempt) attempts++;
            const answer = await review(brief + (attempt ? '\n前次回执无效。仅给最必要的一至两处修正，勿输出推理。' : ''), text);
            if (!answer.ok) {
                if (!attempt && answer.reason === 'incomplete') continue;
                outputs[i] = answer;
                return;
            }
            const parsed = parseEditorial(answer.text);
            if (!parsed || new Set(parsed.edits.map((e)=>e.id)).size !== parsed.edits.length || parsed.edits.some((e)=>!ids.has(e.id))) {
                if (!attempt) continue;
                outputs[i] = {
                    ok: false,
                    reason: 'invalid'
                };
                return;
            }
            items[i] = parsed;
            receipts[i] = digest(answer.text).slice(0, 12);
            outputs[i] = answer;
            return;
        }
    }
    for(let i = 0; i < sections.length; i += 2){
        await Promise.all(sections.slice(i, i + 2).map((part, k)=>check(part, i + k)));
        const failure = outputs.find((out)=>out && !out.ok && out.reason === 'quota') ?? outputs.find((out)=>out && !out.ok);
        if (failure) return failure;
    }
    const first = outputs[0];
    if (!first?.ok || outputs.some((out)=>!out.ok || out.model !== first.model) || items.length !== sections.length) return {
        ok: false,
        reason: 'invalid'
    };
    notes.push('分段核对 ' + sections.length + ' 段，重试 ' + attempts + ' 次，完整回执 ' + receipts.join('、'));
    return {
        ok: true,
        model: first.model,
        text: JSON.stringify({
            edits: items.flatMap((p)=>p.edits),
            unresolved: [
                ...new Set(items.flatMap((p)=>p.unresolved))
            ],
            receipts
        })
    };
}
export async function editDraft(initial, input, limits, review, validate) {
    let draft = structuredClone(initial);
    const initialTargets = bindTargets(draft, limits).targets;
    const sourceNumbers = new Set(input.evidence.flatMap((e)=>units(e.content)));
    const charts = plain(initial.deck) && Array.isArray(initial.deck.slides) ? initial.deck.slides.flatMap((s, i)=>plain(s) && s.chart ? [
            {
                slide: i + 1,
                chart: s.chart
            }
        ] : []) : [];
    const notes = [], marks = [], changes = [], declined = [];
    const from = digest(JSON.stringify(initialTargets));
    let unresolved = [], count = 0, skipped = 0;
    const warnings = growthChecks(input.evidence);
    for (const warning of warnings)notes.push('经营数据复算｜' + warning + ' 在交付回复中提示需核对的口径，不写进汇报正文。');
    if (plain(draft.deck) && input.evidence.length === 1 && !input.unread && !input.partial && !input.evidence[0].partial) {
        const backup = structuredClone(draft);
        const fixes = normalizeQuotation(draft.deck.slides, input.evidence[0].content, input.request);
        if (fixes.length) {
            try {
                validate(draft);
                count += fixes.length;
                notes.push(...fixes.map((s)=>'金额复核｜' + s));
            } catch  {
                draft = backup;
                notes.push('金额复核｜复算标注无法放入原字段，须复核原始报价比例。');
            }
        }
    }
    const style = polishLabels(draft, input.request, (d)=>validate(d));
    if (input.evidence.length === 1 && !input.unread && !input.partial && !input.evidence[0].partial && plain(draft.deck)) style.push(...planPeriods(draft.deck.slides, input.evidence[0].content, input.request, ()=>validate(draft)));
    if (style.length) notes.push('正文用语整理 ' + style.length + ' 处，' + Array.from(new Set(style)).join('、'));
    const source = input.evidence.map((e)=>e.digest.slice(0, 16)).join(',') || '未取得原件，仅审稿内逻辑和表达';
    if (!input.unread && !input.partial) {
        for (const issue of quoteShares(input.evidence))notes.push('原件金额复核｜' + issue);
    }
    const status = ()=>[
            '内置审校｜原件 ' + source + (input.partial || input.unread ? '（提取范围不完整）' : '') + '｜初稿 ' + from.slice(0, 16) + '｜终稿 ' + digest(JSON.stringify(bindTargets(draft, limits).targets)).slice(0, 16) + '｜已改 ' + count + ' 处｜未采纳 ' + skipped + ' 处',
            ...marks,
            ...changes.slice(0, 7),
            ...notes,
            ...unresolved.map((s)=>'需核实：' + s)
        ];
    if (!initialTargets.length || JSON.stringify(initialTargets).length > 52000) {
        notes.push('审校未执行：待审正文为空或超过单次审校范围，请分节复核。');
        return {
            draft,
            notes: status()
        };
    }
    if (input.evidence.length === 1 && !input.unread && !input.partial && !input.evidence[0].partial) {
        const sourceText = input.evidence[0].content;
        if (plain(draft.deck)) notes.push(...restoreHeadings(draft.deck.slides, sourceText, input.request, ()=>validate(draft)));
        const b = bindTargets(draft, limits);
        const multi = reportingPeriods(sourceText).length > 1;
        if (!/原话|引语|逐字|保留|照录|不改|仅排版|只排版/u.test(input.request)) {
            for (const t of b.targets){
                if (!/^deck[.]slides[.]\d+[.](?:rows[.]\d+[.]\d+|bullets[.]\d+|body|note|exception|title)$/u.test(t.field)) continue;
                const scoped = /[.](?:note|exception)$/u.test(t.field) ? sourceNote(t.text, sourceText) : t.field.endsWith('.body') ? cleanSummary(t.text) : t.text;
                const revised = restoreRuleUnit(clarifyDirection(scoped, sourceText), sourceText);
                if (revised && revised !== t.text && revised.length <= t.max && !personalCause(revised)) {
                    b.setters[t.id - 1](revised);
                    try {
                        validate(draft);
                        t.text = revised;
                        count++;
                        notes.push('行文复核｜' + t.field + ' 根据原文厘清适用范围、动作对象或删除空泛自评。');
                    } catch  {
                        b.setters[t.id - 1](t.text);
                    }
                }
                if (!/(?:未|需)/u.test(t.text) || /[.](?:title|note|exception)$/u.test(t.field)) continue;
                const row = t.field.includes('.rows.') ? t.field.slice(0, t.field.lastIndexOf('.') + 1) : '';
                const context = row ? b.targets.filter((c)=>c.field.startsWith(row)).map((c)=>c.text).join('｜') : '';
                const replacement = multi ? historicalRequest(t.text, sourceText) : restorePlan(t.text, sourceText, context);
                if (!replacement || replacement === t.text || replacement.length > t.max || personalCause(replacement)) continue;
                b.setters[t.id - 1](replacement);
                try {
                    validate(draft);
                } catch  {
                    b.setters[t.id - 1](t.text);
                    continue;
                }
                t.text = replacement;
                notes.push('时点核对｜' + t.field + (multi ? ' 按月报原文注明协调需求的提出月份。' : ' 按原件保留后续安排，不反推当前缺失。'));
                count++;
            }
        }
        const benefit = restoreTimeResult(b.targets, sourceText, input.request);
        if (benefit && !personalCause(benefit.text)) {
            const pos = benefit.id - 1;
            b.setters[pos](benefit.text);
            try {
                validate(draft);
                b.targets[pos].text = benefit.text;
                notes.push('时效核对｜' + b.targets[pos].field + ' 按原文保留“' + benefit.quote + '”，交由两轮审校核对。');
                count++;
            } catch  {
                b.setters[pos](b.targets[pos].text);
            }
        }
        const added = pairedResult(b.targets, input.evidence[0].content, input.request);
        if (added && !personalCause(added.text)) {
            const pos = added.id - 1;
            b.setters[pos](added.text);
            try {
                validate(draft);
                notes.push('指标补核｜' + b.targets[pos].field + ' 根据与累计量并列的原件结果补入“' + added.quote + '”，同时送交两轮审校。');
                count++;
            } catch  {
                b.setters[pos](b.targets[pos].text);
            }
        }
    }
    for(let turn = 1; turn <= 3; turn++){
        const targets = bindTargets(draft, limits).targets;
        const cases = turn === 3 && marks.length === 2 && input.evidence.length ? actionCases(targets, input.request) : [];
        if (turn === 3 && !cases.length) break;
        const actions = new Set(cases.flatMap((c)=>c.cells.map((t)=>t.id)));
        const request = JSON.stringify({
            ...input,
            targets,
            charts,
            priorConcerns: unresolved,
            previouslyRejected: declined,
            checks: reviewHints(targets, input.evidence)
        });
        const role = turn > 1 && !marks.length ? '上一次没有得到可执行回执，重新独立对照原件审读。只选最多4个关键问题，严格按E、U、END格式，每条一行。' : turn === 1 ? editorFactPass : editorBusinessPass;
        const system = editorBrief + '\n' + role + '\n' + protocol;
        const grouped = targets.length > 108;
        let response = turn === 3 ? await review(actionBrief + '\n' + protocol, JSON.stringify({
            ...input,
            cases
        })) : grouped ? await sectionReview(targets, input, {
            charts,
            priorConcerns: unresolved,
            previouslyRejected: declined
        }, review, system, notes) : await review(system, request);
        if (!grouped && turn === 2 && marks.length && (!response.ok && response.reason === 'incomplete' || response.ok && !parseEditorial(response.text))) {
            const fault = response.ok ? '格式错误' : response.detail ?? response.reason;
            notes.push('复审首次响应未采用（' + fault + '），对同一修订稿重新核对。');
            const focus = JSON.stringify({
                ...input,
                targets,
                charts,
                priorConcerns: unresolved
            });
            response = await review(editorBrief + '\n' + editorBusinessPass + '\n' + protocol + '\n复审重试。只改最影响理解的至多三处问题，不输出推演过程。', focus);
        }
        if (!response.ok && response.reason === 'quota') {
            notes.push('模型账户余额不足，已停止后续审校。请在当前模型账户补充额度后重试。未完成的部分不能视为已核准。');
            break;
        }
        if (turn === 3 && (!response.ok || !parseEditorial(response.text))) {
            notes.push('行动复核未完成，未使用本次替换。请根据原件逐项确认重点项目及验证条件。');
            break;
        }
        if (!response.ok) {
            notes.push('第' + turn + '次模型审校未完成（' + response.reason + (response.detail ? '/' + response.detail : '') + '），未使用该轮结果。');
            if (turn === 1 && response.reason === 'incomplete') continue;
            break;
        }
        const parsed = parseEditorial(response.text);
        if (!parsed) {
            notes.push('第' + turn + '次审校回执无法解析，未执行该轮改写。');
            if (turn === 1) continue;
            break;
        }
        const prior = structuredClone(draft), bindings = bindTargets(draft, limits);
        const applied = [], seen = new Set();
        let rejected = 0;
        for (const e of parsed.edits){
            const t = targets[e.id - 1], s = e.replacement.trim();
            if (t && t.text === s) continue;
            if (!t || turn === 3 && (!actions.has(e.id) || /已(?:经|完成|落地|成交|签约|确认)|确保|承诺|必须达|批复|已通过/u.test(s)) || seen.has(e.id) || personalCause(s) || personalCause(e.reason)) {
                rejected++;
                continue;
            }
            const doc = input.evidence.length === 1 && !input.partial && !input.unread ? input.evidence[0].content : '';
            if (doc && (/[.](?:note|exception)$/u.test(t.field) && sourceNote(s, doc) !== s || clarifyDirection(s, doc) !== s || restoreRuleUnit(s, doc) !== s)) {
                declined.push({
                    id: e.id,
                    why: '保留原文中的适用边界和推广对象'
                });
                rejected++;
                continue;
            }
            if (changedTestScope(t.text, s)) {
                declined.push({
                    id: e.id,
                    why: '保留原有试验对象、环境和阶段'
                });
                rejected++;
                continue;
            }
            if (editorialAside(s) && !editorialAside(t.text)) {
                declined.push({
                    id: e.id,
                    why: '新增审核旁白，请用业务事实说明适用范围'
                });
                rejected++;
                continue;
            }
            const historic = /(?:前期|早期|先后|此前|原先|曾经|(?:\d+月|曾)提出)/u.test(t.text);
            if (historic && !/(?:前期|早期|先后|此前|原先|曾经|(?:\d+月|曾)提出)/u.test(s) && /(?:需协调|需提供|仍需|本期|本月|当前|目前)/u.test(s)) {
                declined.push({
                    id: e.id,
                    why: '保留历史诉求的提出时点'
                });
                rejected++;
                continue;
            }
            const risk = lostDocumentScope(t.text, s) ? '文件范围被删除' : changedScope(t.text, s) ?? protectReportFacts(t.text, s);
            const reason = (risk && !restoresQualifier(t.text, s, input.evidence) && !(!input.partial && !input.unread && !input.evidence[0]?.partial && expandsStage(t.text, s, input.evidence)) ? risk : undefined) || (!guard(t, s, sourceNumbers) ? '超长或原文受保护' : undefined);
            if (reason) {
                declined.push({
                    id: e.id,
                    why: reason
                });
                rejected++;
                continue;
            }
            seen.add(e.id);
            bindings.setters[e.id - 1](s);
            try {
                validate(draft);
            } catch  {
                bindings.setters[e.id - 1](t.text);
                rejected++;
                continue;
            }
            applied.push(e);
        }
        try {
            validate(draft);
        } catch  {
            draft = prior;
            rejected += applied.length;
            applied.length = 0;
        }
        for (const e of applied)changes.push('改写 ' + targets[e.id - 1].field + '：' + clean(e.reason, 55));
        count += applied.length;
        skipped += rejected;
        unresolved = Array.from(new Set([
            ...unresolved,
            ...parsed.unresolved.filter((s)=>!personalCause(s))
        ]));
        marks.push((turn === 3 ? '行动复核' : '独立审校 ' + turn) + '｜' + response.model + '｜审阅 ' + (turn === 3 ? actions.size : targets.length) + ' 个文本项｜修订 ' + applied.length + ' 处｜退回 ' + rejected + ' 处｜回执 ' + digest(response.text).slice(0, 16));
    }
    if (marks.length >= 2 && !input.partial && !input.unread && unresolved.length) {
        const binding = bindTargets(draft, limits);
        for (const t of binding.targets){
            if (!/^deck[.]slides[.]\d+[.](?:rows[.]\d+[.]\d+|bullets[.]\d+|body)$/u.test(t.field)) continue;
            const patch = optionalShare(t.text, input.request, input.evidence.map((e)=>e.content), unresolved);
            if (!patch) continue;
            binding.setters[t.id - 1](patch.text);
            try {
                validate(draft);
            } catch  {
                binding.setters[t.id - 1](t.text);
                continue;
            }
            count++;
            notes.push('口径核对｜' + t.field + ' 将未明确分母的括注 ' + patch.value + ' 留在核验记录，正文保留业务安排。未核清前不要补回该比例。');
        }
    }
    if (marks.length < 2) notes.push('本稿未完成双轮审校，不得作为已核准稿。请核对本次回读内容及原件，向用户说明未完成的范围。');
    if (declined.length) {
        const report = new Map();
        for (const e of declined)report.set(e.why, (report.get(e.why) ?? 0) + 1);
        notes.push('改写保护记录｜' + [
            ...report
        ].map(([reason, n])=>reason + ' ' + n + ' 处').join('，'));
    }
    return {
        draft,
        notes: status()
    };
}
export async function reviewReport(ctx, exec, config, initial, limits, validate) {
    if (privateReportText(initial)) throw new OfficeError('OFFICE_ARGUMENT', '正文含可识别的个人私事或健康原因，未生成文件。请直接去掉个人原因、岗位身份和相关细节，保留工作交接情况、进度影响和补救措施，再生成。');
    if (initial.keepText === true || !exec.agent?.session?.deriveMessages) return {
        draft: initial,
        notes: [
            '保留原文，未执行自动改写。'
        ]
    };
    const input = await evidenceFor(ctx, exec, config, initial.sourceFiles);
    exec.signal.throwIfAborted();
    if (/(?:一字不改|原文照录|只排版|不要(?:润色|改写)|不改(?:文案|原文|文字))/u.test(input.request)) return {
        draft: initial,
        notes: [
            '保留原文，未执行自动改写。'
        ]
    };
    input.request = omitPersonalCauses(input.request);
    let retried = 0, quota = false;
    const result = await editDraft(initial, input, limits, async (system, text)=>{
        const call = async ()=>{
            if (quota) return {
                ok: false,
                reason: 'quota'
            };
            const answer = await runEditorModel(ctx, exec, {
                system,
                text,
                timeoutMs: 180000,
                maxTokens: 32768
            });
            if (!answer.ok && answer.reason === 'quota') quota = true;
            return answer;
        };
        let res = await call();
        if (!res.ok && res.reason === 'failed' && !exec.signal.aborted) {
            retried++;
            res = await call();
        }
        exec.signal.throwIfAborted();
        return res;
    }, validate);
    if (retried) result.notes.push('模型调用失败后已按同一内容重试 ' + retried + ' 次，实际完成轮数以独立审校回执为准。');
    if (privateReportText(result.draft)) return {
        draft: initial,
        notes: [
            '审校替换带入个人信息，已退回原稿。未通过终审，请重核。'
        ]
    };
    const keys = input.evidence.length === 1 && !input.unread && !input.partial && !input.evidence[0].partial ? metricKeys(input.evidence[0].content, input.request) : [];
    return {
        ...result,
        metricKeys: keys,
        timing: timingProof(input.evidence)
    };
}
export async function checkReportFile(data, signal, terms) {
    const doc = await inspectFile({
        path: 'report.pptx'
    }, data, signal);
    const body = doc.positions.filter((p)=>p.location.includes('·正文'));
    const text = canon(body.map((p)=>p.text).join(''));
    const missing = terms.filter((v)=>!text.includes(canon(v))).slice(0, 4);
    return [
        '成稿回读｜文件 ' + doc.version.slice(0, 16) + '｜' + new Set(body.map((p)=>p.slide)).size + ' 页有正文｜' + (missing.length ? '须核对正文：' + missing.map((v)=>clean(v, 35)).join('、') : '已核对送审标题或重点文字')
    ];
}
