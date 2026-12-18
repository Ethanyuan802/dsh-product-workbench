import X from 'xlsx-populate';
import { missingEvidence } from './excel-comparison.js';
import { formula, letters, validation } from './excel-export.js';
export const reviewColumns = [
    {
        key: 'review',
        label: '证据核查',
        width: 17
    },
    {
        key: 'schedule',
        label: '日期与人日检查',
        width: 20
    },
    {
        key: 'dependency',
        label: '前置检查',
        width: 19
    },
    {
        key: 'commitment',
        label: '承诺范围',
        width: 16
    }
];
export function dependencyIssue(rows) {
    const links = new Map();
    for (const row of rows){
        const id = String(row.requirementId ?? '').trim().toUpperCase();
        const prev = String(row.predecessorId ?? '').trim().toUpperCase();
        if (id && prev) links.set(id, prev);
        if (id && prev === id) return `任务 ${id} 存在自身依赖，请更正前置任务编号。`;
    }
    const visited = new Set();
    for (const start of links.keys()){
        if (visited.has(start)) continue;
        const path = new Map();
        let id = start;
        while(id && !visited.has(id)){
            const from = path.get(id);
            if (from !== undefined) {
                const loop = [
                    ...path.keys()
                ].slice(from);
                const names = loop.length > 8 ? [
                    ...loop.slice(0, 8),
                    '…',
                    id
                ] : [
                    ...loop,
                    id
                ];
                return '前置任务存在循环依赖，请核对 ' + names.join(' → ') + '。';
            }
            path.set(id, path.size);
            id = links.get(id) ?? '';
        }
        for (const key of path.keys())visited.add(key);
    }
}
export function checkRelease(rows, edited = false) {
    const ids = new Map();
    rows.forEach((row, i)=>{
        const id = String(row.requirementId ?? '').trim().toUpperCase();
        if (/[?*~]/u.test(id)) throw new Error('任务编号不能包含 Excel 查找通配符。');
        if (ids.has(id)) throw new Error(`任务编号 ${id} 重复，请核对第 ${ids.get(id)}、${i + 5} 行。`);
        if (id) ids.set(id, i + 5);
        if (id) row.requirementId = String(row.requirementId).trim();
        if (row.predecessorId) row.predecessorId = String(row.predecessorId).trim();
        if (row.predecessorId && /[,，、;；|\r\n]/u.test(String(row.predecessorId))) throw new Error(`releaseRows[${i}].predecessorId 第 ${i + 5} 行 N 列只接受一个前置任务编号。多项直接前置需分别核实，不可用拼接编号代替。`);
        if (!edited && row.predecessorId && /[?*~]/u.test(String(row.predecessorId))) throw new Error('前置任务编号不能包含 Excel 查找通配符。');
        if ([
            '本版交付',
            '下版候选',
            '后续验证'
        ].includes(String(row.version))) {
            if (row.planningCategory && row.planningCategory !== row.version) throw new Error('版本列与规划归类冲突。');
            row.planningCategory = row.version;
            row.version = null;
        }
        if (!edited && [
            '下版候选',
            '后续验证'
        ].includes(String(row.planningCategory))) row.status ??= '不适用';
        if (!row.status) throw new Error(`releaseRows[${i}].status 第 ${i + 5} 行 H 列请明确执行状态，尚未启动可填待开始，只有明确不适用的事项才填不适用。`);
    });
    const issue = dependencyIssue(rows);
    if (issue) throw new Error(issue + '计划不可执行，请先修正依赖。' + (edited ? '批准状态保留在原表。' : ''));
}
const validDate = (address)=>`IF(ISNUMBER(${address}),AND(${address}>=1,${address}<=2958465,${address}<>60,INT(${address})=${address}),${address}="")`;
const validDays = (address)=>`OR(${address}="",AND(ISNUMBER(${address}),${address}>=0))`;
export function scheduleValidation(sheet, r, start, end, days) {
    const a = start + r, b = end + r;
    for (const addr of [
        a,
        b
    ]){
        sheet.cell(addr).dataValidation(validation('请输入有效日期，结束日不得早于开始日。', {
            formula1: `AND(${validDate(addr)},OR(${a}="",${b}="",${b}>=${a}))`
        }));
    }
    if (days) sheet.cell(days + r).dataValidation(validation('请输入非负人日，未知请留空。', {
        formula1: validDays(days + r)
    }));
}
const proofGaps = [
    '待补',
    '再补',
    '后补',
    '待提供',
    '未提供',
    '待核',
    '待验证',
    '待确认',
    '未核',
    '未验证',
    '暂无',
    '缺少',
    '无记录',
    '无证据',
    '占位',
    '稍后',
    '尚未',
    'tbd',
    'todo'
];
const emptyProof = [
    ...missingEvidence,
    '',
    '空',
    '无原件',
    '不详',
    '待填',
    '待录入',
    '/',
    '待查',
    '未确认',
    '未填写',
    '待上传',
    '未上传',
    '无附件',
    '待完善',
    '…'
];
const proofDelimiters = [
    '【',
    '】',
    '[',
    ']',
    '（',
    '）',
    '(',
    ')',
    '《',
    '》'
];
export function proofGap(value) {
    const v = String(value ?? '').toLowerCase().replace(/[\x00-\x20　。！!.]/gu, '');
    return emptyProof.includes(proofDelimiters.reduce((s, c)=>s.replaceAll(c, ''), v)) || proofGaps.some((part)=>v.includes(part));
}
function review(row, done) {
    return (row.status ?? row.result) !== done ? '未申报' : proofGap(row.evidence) ? '待补证' : proofGap(row.verificationRecord) ? '待核验' : '已填记录';
}
function proofMissing(address) {
    const ref = [
        ' ',
        '　',
        '。',
        '！',
        '!',
        '.'
    ].reduce((v, c)=>`SUBSTITUTE(${v},"${c}","")`, `LOWER(CLEAN(${address}))`);
    const bare = proofDelimiters.reduce((v, c)=>`SUBSTITUTE(${v},"${c}","")`, ref);
    const equals = `AND(ISERROR(FIND("|",${ref})),ISNUMBER(FIND("|"&${bare}&"|","|${emptyProof.join('|')}|")))`;
    return `OR(${equals},${proofGaps.map((item)=>`ISNUMBER(FIND("${item}",${ref}))`).join(',')})`;
}
function proofFormula(r, release) {
    const [status, ev, record, done] = release ? [
        'H',
        'K',
        'O',
        '已完成'
    ] : [
        'G',
        'H',
        'J',
        '通过'
    ];
    return `IF(${status}${r}<>"${done}","未申报",IF(${proofMissing(ev + r)},"待补证",IF(${proofMissing(record + r)},"待核验","已填记录")))`;
}
function dateText(serial) {
    const d = X.numberToDate(serial);
    return [
        d.getFullYear(),
        String(d.getMonth() + 1).padStart(2, '0'),
        String(d.getDate()).padStart(2, '0')
    ].join('-');
}
function stat(sheet, address, expression, initial) {
    formula(sheet, address, expression, initial);
    sheet.cell(address).style({
        bold: true,
        fontFamily: 'Microsoft YaHei',
        fontSize: 11,
        wrapText: true,
        verticalAlignment: 'center',
        fill: 'E7F0F8'
    });
}
function checkRequirementIds(rows) {
    const seen = new Map();
    for (const [i, row] of rows.entries()){
        const id = String(row.id ?? '').normalize('NFKC').trim().toUpperCase();
        if (!id) continue;
        if (seen.has(id)) throw new Error(`需求编号 ${id} 重复，请核对第 ${seen.get(id)}、${i + 5} 行。`);
        seen.set(id, i + 5);
    }
}
function additionalPredecessors(rows) {
    const ids = new Set(rows.map((r)=>String(r.requirementId ?? '').trim().toUpperCase()).filter(Boolean));
    return rows.map((row)=>{
        const primary = String(row.predecessorId ?? '').trim().toUpperCase();
        const extra = new Set();
        for (const clause of String(row.riskDependencies ?? '').toUpperCase().split(/[。；;！？\n]/u)){
            const list = clause.match(/(?:前置(?:任务|条件|编号)?|依赖(?:任务|项)?|需先完成)\s*[:：]?\s*([A-Z0-9][^。；;！？\n]*)/u)?.[1];
            if (!list) continue;
            const scope = list.split(/(?:若|如未|如果|否则|可选|不依赖|不含|除外|[（(])/u, 1)[0];
            for (const id of scope.match(/[A-Z0-9]+(?:[._-][A-Z0-9]+)*/gu) ?? []){
                if (id !== primary && (ids.has(id) || /^[A-Z]+[-_]\d+$/u.test(id))) extra.add(id);
            }
        }
        return [
            ...extra
        ];
    });
}
export function releaseWarnings(rows) {
    const notes = [];
    if (rows.length && rows.every((r)=>r.status === '不适用' && r.startDate == null && r.endDate == null && r.approvalStatus !== '已批准')) {
        notes.push('全表未排日期且执行状态均为不适用。若为尚未启动的建议，请改填待开始，未确认的日期与审批留空。');
    }
    additionalPredecessors(rows).forEach((extra, i)=>{
        if (extra.length) notes.push(`第 ${i + 5} 行 J 列另列前置 ${extra.join('、')}。N 列仅检查一个编号，其余前置尚未核实。`);
    });
    return notes;
}
export function writeReleaseDependencies(sheet, rows, computed) {
    const ids = 'ReleasePlan[任务编号]', last = rows.length + 4;
    const positions = new Map(rows.map((row, i)=>[
            String(row.requirementId ?? '').toUpperCase(),
            i
        ]));
    const previous = rows.map((row)=>positions.get(String(row.predecessorId ?? '').toUpperCase()));
    const risks = new Map();
    const additional = additionalPredecessors(rows);
    function dependency(i) {
        if (risks.has(i)) return risks.get(i);
        const row = rows[i], prev = previous[i];
        if (additional[i].length) return '另有前置待核';
        if (!row.predecessorId) return '无前置';
        if (prev === undefined || !String(rows[prev].requirementId ?? '').trim()) return '待核实';
        const p = rows[prev];
        const direct = p.status === '已取消' ? '前置已取消' : row.planningCategory === '本版交付' && p.status !== '已完成' && [
            '下版候选',
            '后续验证'
        ].includes(String(p.planningCategory)) ? '前置非本版' : p.status === '不适用' && p.approvalStatus !== '已批准' && p.startDate == null && p.endDate == null ? '前置状态待核' : p.status === '不适用' ? '前置不适用' : p.status === '受阻' ? '前置受阻' : p.approvalStatus === '待审批' || p.approvalStatus === '未批准' ? '前置审批待核' : p.endDate == null || row.startDate == null ? '待核实' : Number(p.endDate) > Number(row.startDate) ? '前置冲突' : '';
        const upstream = direct || p.status === '已完成' ? '' : dependency(prev);
        const result = direct || (!upstream || upstream === '无前置' ? '正常' : upstream);
        risks.set(i, result);
        return result;
    }
    for (const [i, row] of rows.entries()){
        const r = i + 5;
        const match = `MATCH(N${r},${ids},0)`;
        const at = (col)=>`INDEX($${col}$5:$${col}$${last},${match})`;
        const prevEnd = `INDEX(ReleasePlan[计划结束],${match})`;
        const prevCheck = `INDEX(ReleasePlan[日期与人日检查],${match})`;
        const unsafeId = [
            '?',
            '*',
            '~'
        ].map((c)=>`ISNUMBER(FIND("${c}",N${r}))`).join(',');
        const invalidWindow = (check, edge)=>`OR(NOT(ISNUMBER(${edge})),${edge}<=0,${check}="日期异常",${check}="日期倒序")`;
        const status = at('H'), scope = at('L'), approval = at('M'), risk = at('R');
        const rules = [
            [
                `N${r}=""`,
                '无前置'
            ],
            [
                `N${r}=A${r}`,
                '自身依赖'
            ],
            [
                `OR(${unsafeId})`,
                '待核实'
            ],
            [
                `COUNTIF(${ids},N${r})<>1`,
                '待核实'
            ],
            [
                `${status}="已取消"`,
                '前置已取消'
            ],
            [
                `AND(L${r}="本版交付",${status}<>"已完成",OR(${scope}="下版候选",${scope}="后续验证"))`,
                '前置非本版'
            ],
            [
                `AND(${status}="不适用",${approval}<>"已批准",${at('F')}="",${at('G')}="")`,
                '前置状态待核'
            ],
            [
                `${status}="不适用"`,
                '前置不适用'
            ],
            [
                `${status}="受阻"`,
                '前置受阻'
            ],
            [
                `OR(${approval}="待审批",${approval}="未批准")`,
                '前置审批待核'
            ],
            [
                `OR(${invalidWindow('Q' + r, 'F' + r)},${invalidWindow(prevCheck, prevEnd)})`,
                '待核实'
            ],
            [
                `${prevEnd}>F${r}`,
                '前置冲突'
            ],
            [
                `${status}="已完成"`,
                '正常'
            ],
            [
                `${risk}="无前置"`,
                '正常'
            ]
        ];
        const single = rules.reduceRight((rest, [test, label])=>`IF(${test},"${label}",${rest})`, risk);
        const expr = additional[i].length ? `IF(J${r}<>"","另有前置待核",${single})` : single;
        const commitment = `IF(AND(H${r}<>"",L${r}="本版交付",M${r}="已批准",H${r}<>"已取消",H${r}<>"不适用"),IF(OR(R${r}="正常",R${r}="无前置"),"已承诺","已承诺（前置有风险）"),"未承诺")`;
        if (computed) {
            if (i === 0) {
                computed[18] = single;
                computed[19] = commitment;
            }
            const result = dependency(i);
            const promised = row.planningCategory === '本版交付' && row.approvalStatus === '已批准' && row.status !== '已取消' && row.status !== '不适用';
            formula(sheet, 'R' + r, expr, result);
            formula(sheet, 'S' + r, commitment, !promised ? '未承诺' : [
                '正常',
                '无前置'
            ].includes(result) ? '已承诺' : '已承诺（前置有风险）');
        } else {
            sheet.cell('R' + r).formula(expr);
            sheet.cell('S' + r).formula(commitment);
        }
    }
}
export function writeReview(sheet, rows, release, columns) {
    const last = 4 + rows.length, total = last + 1, done = release ? '已完成' : '通过';
    const computed = {};
    const state = rows.map((row)=>review(row, done));
    const ids = 'ReleasePlan[任务编号]', ends = 'ReleasePlan[计划结束]', starts = 'ReleasePlan[计划开始]', estimates = 'ReleasePlan[预计人日]';
    const checks = 'ReleasePlan[日期与人日检查]';
    if (!release) checkRequirementIds(rows);
    for (const [i, row] of rows.entries()){
        const r = i + 5;
        const derived = (column, expr, initial)=>{
            if (i === 0) computed[column] = expr;
            formula(sheet, letters(column) + r, expr, initial);
        };
        derived(release ? 16 : 11, proofFormula(r, release), state[i]);
        if (!release) continue;
        const check = `IF(NOT(AND(${validDate('F' + r)},${validDate('G' + r)})),"日期异常",IF(AND(F${r}<>"",G${r}<>"",G${r}<F${r}),"日期倒序",IF(NOT(${validDays('I' + r)}),"人日异常",IF(TRIM(SUBSTITUTE(SUBSTITUTE(CLEAN(A${r}),"　"," ")," "," "))="","缺任务编号",IF(OR(F${r}="",G${r}=""),"待补日期",IF(I${r}="","待补估算","正常"))))))`;
        derived(17, check, row.startDate == null || row.endDate == null ? '待补日期' : row.estimatedDays == null ? '待补估算' : '正常');
    }
    if (release) writeReleaseDependencies(sheet, rows, computed);
    const results = release ? 'ReleasePlan[执行状态]' : `G5:G${last}`;
    const reviews = release ? 'ReleasePlan[证据核查]' : `K5:K${last}`;
    const declared = rows.filter((row)=>(row.status ?? row.result) === done).length;
    const label = release ? '申报完成' : '申报通过';
    sheet.row(total).height(50);
    const totalCount = release ? `"全表 "&ROWS(${ids})&" 条"&IF(OR(COUNTBLANK(${ids})>0,COUNTIF(${checks},"缺任务编号")>0),"（缺任务编号）","")` : `"全表 "&ROWS(A5:A${last})&" 条"&IF(COUNTBLANK(A5:A${last})>0,"（缺需求编号 "&COUNTBLANK(A5:A${last})&" 条）","")`;
    const missing = release ? 0 : rows.filter((row)=>row.id == null).length;
    stat(sheet, 'A' + total, totalCount, `全表 ${rows.length} 条` + (missing ? `（缺需求编号 ${missing} 条）` : ''));
    stat(sheet, (release ? 'H' : 'G') + total, `"${label} "&COUNTIF(${results},"${done}")&" 条"`, `${label} ${declared} 条`);
    for (const [i, name] of [
        '待补证',
        '待核验',
        '已填记录'
    ].entries()){
        stat(sheet, letters((release ? 11 : 8) + i) + total, `"${name} "&COUNTIF(${reviews},"${name}")&" 条"`, `${name} ${state.filter((s)=>s === name).length} 条`);
    }
    if (!release) return;
    const ready = rows.every((r)=>typeof r.estimatedDays === 'number');
    const sum = ready ? rows.reduce((t, r)=>t + Number(r.estimatedDays), 0) : '待补估算';
    const invalidEstimate = `COUNT(${estimates})+COUNTBLANK(${estimates})<ROWS(${estimates})`;
    stat(sheet, 'I' + total, `IF(OR(COUNTIF(${estimates},"<0"),${invalidEstimate}),"人日异常",IF(COUNT(${estimates})=ROWS(${estimates}),SUM(${estimates}),"待补估算"))`, sum);
    sheet.cell('A2').value('计划窗口');
    sheet.cell('B2').style({
        wrapText: true,
        verticalAlignment: 'center'
    });
    sheet.cell('C2').value('明细日期跨度');
    sheet.range('D2:G2').merged(true);
    const period = rows.some((r)=>!r.startDate || !r.endDate) ? '待补日期' : dateText(Math.min(...rows.map((r)=>Number(r.startDate)))) + ' 至 ' + dateText(Math.max(...rows.map((r)=>Number(r.endDate))));
    stat(sheet, 'D2', `IF(OR(COUNTIF(${checks},"日期异常"),COUNTIF(${checks},"日期倒序")),"日期异常",IF(OR(COUNT(${starts})<>ROWS(${starts}),COUNT(${ends})<>ROWS(${ends})),"待补日期",TEXT(MIN(${starts}),"yyyy-mm-dd")&" 至 "&TEXT(MAX(${ends}),"yyyy-mm-dd")))`, period);
    sheet.range('H2:I2').merged(true);
    const visible = `IF(COUNTBLANK(${ids})=0,SUBTOTAL(103,${ids}),SUBTOTAL(103,${reviews}))`;
    const incomplete = `AND(COUNTBLANK(${ids})>0,COUNTBLANK(${reviews})>0)`;
    const missingIds = `COUNTIF(${checks},"缺任务编号")`;
    const idNote = `IF(OR(SUBTOTAL(103,${ids})<${visible},AND(${visible}=ROWS(${ids}),${missingIds}>0)),"（缺任务编号）",IF(${missingIds}>COUNTBLANK(${ids}),"（全表有缺号）",""))`;
    stat(sheet, 'H2', `"当前筛选 "&IF(${incomplete},"待核行数",${visible}&" 条"&${idNote})`, `当前筛选 ${rows.length} 条`);
    stat(sheet, 'J2', `"可见人日 "&IF(${incomplete},"待核行数",IF(${visible}=0,"无记录",IF(OR(SUBTOTAL(105,${estimates})<0,AND(${invalidEstimate},SUBTOTAL(103,${estimates})>SUBTOTAL(102,${estimates}))),"人日异常",IF(SUBTOTAL(102,${estimates})=${visible},SUBTOTAL(109,${estimates}),"待补估算"))))`, `可见人日 ${sum}`);
    sheet.range('K2:S2').merged(true);
    sheet.cell('K2').value('本版已批准且适用、未取消项计入承诺。前置风险不撤销批准。R 列仅检查 N 列的单项前置，J 列另列条件须逐项复核。请在合计上方插行，手改前置后复核依赖环。');
    sheet.row(2).height(48);
    return {
        headers: columns.map((c)=>c.label),
        last,
        computed
    };
}
export const salesColumns = [
    {
        key: 'manualRate',
        label: '手填转化率',
        width: 17,
        numberFormat: '0.00%',
        valueType: 'number',
        minimum: 0,
        maximum: 1
    },
    {
        key: 'rateSource',
        label: '转化率来源与核查',
        width: 29
    }
];
export function checkSales(rows) {
    const regions = new Map();
    rows.forEach((row, i)=>{
        const { leadCount, dealCount, conversionRate } = row;
        const label = `salesRows[${i}] 第 ${i + 5} 行`;
        const key = String(row.region ?? '').normalize('NFKC').trim().toUpperCase();
        if (!key) throw new Error(`${label} A 列区域不能为空。`);
        if (regions.has(key)) throw new Error(`区域“${row.region}”重复，请合并第 ${regions.get(key)}、${i + 5} 行的成交数和有效线索数，每个区域只保留一行。`);
        regions.set(key, i + 5);
        row.manualRate = conversionRate ?? null;
        if (leadCount == null && dealCount == null) {
            row.rateSource = conversionRate == null ? '待补数据' : '手填';
            return;
        }
        if (typeof leadCount !== 'number' || typeof dealCount !== 'number' || dealCount > leadCount) throw new Error(`${label} E${i + 5}、F${i + 5} 请成对提供成交数和有效线索数，成交数不得超过有效线索数。已暂停总体转化率计算。`);
        const rate = leadCount === 0 ? null : dealCount / leadCount;
        row.rateSource = rate === null ? conversionRate == null ? '分母为零' : '分母为零，手填值未采用' : conversionRate == null ? '按成交数计算' : Math.abs(rate - Number(conversionRate)) > 1e-9 ? '手填冲突，采用计算率' : '计算与手填一致';
        row.conversionRate = rate;
    });
}
export function salesWarnings(rows) {
    return rows.flatMap((row, i)=>/冲突|未采用/u.test(String(row.rateSource)) ? [
            `第 ${i + 5} 行 ${row.rateSource}。原手填率见 G${i + 5}，请核对 E${i + 5}、F${i + 5}。`
        ] : []);
}
export function writeSales(sheet, rows) {
    const last = 4 + rows.length, total = last + 1;
    for (const [i, row] of rows.entries()){
        const r = i + 5;
        const usable = `AND(COUNT(E${r}:F${r})=2,F${r}>0,E${r}>=0,E${r}<=F${r})`;
        const empty = `COUNTBLANK(E${r}:F${r})=2`;
        sheet.cell('G' + r).value(row.manualRate ?? undefined).style('numberFormat', '0.00%');
        formula(sheet, 'D' + r, `IF(${usable},E${r}/F${r},IF(AND(${empty},ISNUMBER(G${r}),G${r}>=0,G${r}<=1),G${r},""))`, typeof row.conversionRate === 'number' ? row.conversionRate : '');
        const actual = `IF(G${r}="","按成交数计算",IF(ABS(D${r}-G${r})>0.000000001,"手填冲突，采用计算率","计算与手填一致"))`;
        const zero = `IF(G${r}="","分母为零","分母为零，手填值未采用")`;
        const source = `IF(${empty},IF(G${r}="","待补数据","手填"),IF(COUNT(E${r}:F${r})<>2,"明细异常",IF(OR(E${r}<0,E${r}>F${r},INT(E${r})<>E${r},INT(F${r})<>F${r}),"明细异常",IF(F${r}=0,${zero},${actual}))))`;
        formula(sheet, 'H' + r, `IF(AND(G${r}<>"",OR(NOT(ISNUMBER(G${r})),G${r}<0,G${r}>1)),"明细异常",${source})`, String(row.rateSource));
    }
    const sum = (k)=>rows.reduce((t, row)=>t + Number(row[k]), 0);
    const complete = rows.every((r)=>r.leadCount != null && r.dealCount != null);
    sheet.cell('C' + total).style('numberFormat', '#,##0.00');
    sheet.cell('C' + (total + 1)).value('区域均值');
    sheet.cell('C' + (total + 2)).value('总体转化率');
    const rates = rows.map((r)=>r.conversionRate).filter((r)=>typeof r === 'number');
    const range = `D5:D${last}`;
    const invalid = `COUNTIF(H5:H${last},"明细异常")>0`;
    stat(sheet, 'D' + (total + 1), `IF(${invalid},"明细异常",IF(COUNT(${range})=0,"无数据",AVERAGE(${range})))`, rates.length ? rates.reduce((a, b)=>a + b, 0) / rates.length : '无数据');
    stat(sheet, 'D' + (total + 2), `IF(${invalid},"明细异常",IF(OR(COUNT(E5:F${last})<>2*ROWS(${range}),SUM(F5:F${last})=0),"缺少有效分母",SUM(E5:E${last})/SUM(F5:F${last})))`, complete && sum('leadCount') ? sum('dealCount') / sum('leadCount') : '缺少有效分母');
    for (const i of [
        1,
        2
    ])sheet.cell('D' + (total + i)).style('numberFormat', '0.00%');
}
