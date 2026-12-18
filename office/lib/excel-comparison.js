export const STUDY_ID = 'pm-comparison-study-v1';
export const issueStatuses = [
    '待确认',
    '无数据',
    '假设待确认',
    '已确认',
    '不适用'
];
export const parties = [
    {
        name: 'productName',
        suffix: 'Own',
        status: 'ownStatus',
        evidence: 'ownEvidence'
    },
    {
        name: 'competitorA',
        suffix: 'A',
        status: 'competitorAStatus',
        evidence: 'evidenceA'
    },
    {
        name: 'competitorB',
        suffix: 'B',
        status: 'competitorBStatus',
        evidence: 'evidenceB'
    }
];
export const sourceColumns = [
    {
        key: 'referenceId',
        label: '资料编号',
        width: 40,
        valueType: 'text'
    },
    {
        key: 'version',
        label: '版本',
        width: 24,
        valueType: 'text'
    },
    {
        key: 'region',
        label: '地域',
        width: 16,
        valueType: 'text'
    },
    {
        key: 'effectiveDate',
        label: '生效日期',
        width: 16,
        valueType: 'date',
        numberFormat: 'yyyy-mm-dd'
    },
    {
        key: 'checkedDate',
        label: '核验日期',
        width: 16,
        valueType: 'date',
        numberFormat: 'yyyy-mm-dd',
        notFuture: true
    },
    {
        key: 'plannedDate',
        label: '计划核验日期',
        width: 16,
        valueType: 'date',
        numberFormat: 'yyyy-mm-dd'
    },
    {
        key: 'value',
        label: '原值或计价方式',
        width: 20
    },
    {
        key: 'unit',
        label: '单位',
        width: 15,
        valueType: 'text'
    },
    {
        key: 'term',
        label: '计价期限',
        width: 16,
        valueType: 'text'
    },
    {
        key: 'discount',
        label: '折扣条件',
        width: 20,
        valueType: 'text'
    },
    {
        key: 'currency',
        label: '币种（如 CNY）',
        width: 18,
        valueType: 'text'
    },
    {
        key: 'expiryDate',
        label: '有效期至',
        width: 16,
        valueType: 'date',
        numberFormat: 'yyyy-mm-dd'
    },
    {
        key: 'page',
        label: '页码或位置',
        width: 36
    },
    {
        key: 'quote',
        label: '原句',
        width: 45,
        valueType: 'text'
    }
];
export function sourceInputs(own) {
    return parties.filter((p)=>own || p.suffix !== 'Own').flatMap(({ suffix })=>sourceColumns.map((field)=>({
                ...field,
                key: field.key + suffix,
                label: suffix + ' ' + (field.key === 'referenceId' ? '资料编号或原文 URL' : field.label)
            })));
}
const text = (key, label, width, required = false)=>({
        key,
        label,
        width,
        required,
        valueType: 'text'
    });
const amount = (key, label, integer = false)=>({
        key,
        label,
        width: 15,
        valueType: 'number',
        minimum: 0,
        integer
    });
export const studyTemplate = {
    id: STUDY_ID,
    name: '方案比较与计点核对（五表）',
    sheetName: '对比矩阵',
    tableKey: 'comparisonRows',
    maxRows: 500,
    rowHeight: 42,
    accentColor: '315A83',
    fields: [
        {
            key: 'scope',
            label: '研究范围',
            valueType: 'text',
            required: true
        },
        {
            key: 'competitorA',
            label: '方案甲',
            valueType: 'text',
            required: true
        },
        {
            key: 'competitorB',
            label: '方案乙',
            valueType: 'text',
            required: true
        },
        {
            key: 'checkedDate',
            label: '汇总日',
            valueType: 'date',
            required: true,
            notFuture: true,
            numberFormat: 'yyyy-mm-dd'
        },
        {
            key: 'dataNote',
            label: '数据说明',
            valueType: 'text',
            required: true
        }
    ],
    columns: [
        text('dimension', '比较维度', 19, true),
        text('criterion', '比较口径', 28, true),
        text('descriptionA', '方案甲', 32, true),
        text('descriptionB', '方案乙', 32, true),
        text('conclusion', '差异判断', 32),
        text('evidenceA', '甲方依据', 28),
        text('evidenceB', '乙方依据', 28),
        text('followUp', '待核实事项', 26)
    ],
    additionalTables: [
        {
            tableKey: 'usageRows',
            sheetName: '使用方式',
            minRows: 2,
            maxRows: 2,
            columns: [
                text('mode', '使用方式', 18, true),
                amount('instances', '实例数', true),
                amount('days', '天数'),
                amount('dailyPoints', '每实例每天点数')
            ]
        },
        {
            tableKey: 'dailyRows',
            sheetName: '使用方式',
            minRows: 0,
            maxRows: 30,
            columns: [
                {
                    ...amount('day', '日号', true),
                    minimum: 1,
                    maximum: 30,
                    required: true
                },
                amount('pointsA', '方式 A 点数'),
                amount('pointsB', '方式 B 点数')
            ]
        },
        {
            tableKey: 'questionRows',
            sheetName: '待确认清单',
            minRows: 0,
            maxRows: 500,
            columns: [
                text('id', '编号', 12, true),
                text('question', '待确认事项', 38, true),
                text('scope', '涉及范围', 20),
                text('impact', '影响', 34),
                text('needed', '需补充的输入', 38),
                {
                    key: 'status',
                    label: '状态',
                    width: 17,
                    allowedValues: issueStatuses
                }
            ]
        },
        {
            tableKey: 'summaryRows',
            sheetName: '结论摘要',
            minRows: 0,
            maxRows: 100,
            columns: [
                text('topic', '主题', 24, true),
                text('finding', '观察与限制', 56, true),
                text('nextStep', '下一步', 45)
            ]
        }
    ]
};
const key = (value)=>String(value ?? '').normalize('NFKC').replace(/\s+/gu, '').toLowerCase();
export const missingEvidence = [
    '待核实',
    '待确认',
    '暂无依据',
    '无依据',
    '暂无',
    '无',
    '无数据',
    '待补充',
    '未提供',
    '未知',
    '不适用',
    '暂无证据',
    '无证据',
    '待补证',
    '待验证',
    '未核实',
    '无来源',
    '暂无来源',
    '待定',
    '已核验',
    '已核实',
    '已确认',
    '已通过',
    '无记录',
    '未核验',
    '待核验',
    '已完成',
    '-',
    '—',
    'n/a',
    'null',
    'tbd'
];
const unwrap = (value)=>value.replace(/^[【\[《(「『“"'`]+|[】\]》)」』”"'`。.!]+$/gu, '');
export function isMissing(value) {
    const input = unwrap(key(value));
    return !input || missingEvidence.includes(input);
}
export function located(value) {
    if (isMissing(value)) return false;
    const ref = key(value);
    const marker = unwrap(ref).split(/[,。:;、(【\[】\])]/u, 1)[0];
    if (isMissing(marker) || /^(?:待补|待提供|待核实|待核验|待确认|待验证|未提供|未核实|未核验|暂无|无依据|无证据|无来源|无数据|无记录|占位|tbd|todo)/u.test(unwrap(ref))) return false;
    return /https?:\/\/[^/\s]+|[a-z\u3400-\u9fff][#:_/.\-]*\d|\d+(?:页|条|章|节|行)|\.(?:pdf|docx?|xlsx?|pptx?|txt|md|html?)\b|《[^》]+》|[【[][^】\]]+[】\]]/iu.test(ref);
}
function comparisonSource(value) {
    if (!located(value)) return false;
    const ref = key(value);
    if (/撤回|撤销|失效|作废|驳回|已废止|prd|需求(?:文档|说明|规格|书|清单)|共同需求|产品需求/u.test(ref)) return false;
    if (/https?:\/\//iu.test(ref)) {
        const links = String(value).match(/https?:\/\/[^\s，。；、【】《》<>]+/giu) ?? [];
        return links.length > 0 && links.every((link)=>{
            try {
                const host = new URL(link).hostname.replace(/\.$/u, '');
                return !!host && !host.includes('..') && !/(?:^|\.)(?:example(?:\.(?:com|net|org))?|invalid|localhost|test|tbd|todo)$/iu.test(host) && !/待核实|待补|占位|示例链接/u.test(link);
            } catch  {
                return false;
            }
        });
    }
    if (/\.(?:pdf|docx?|xlsx?|pptx?|txt|md|html?)\b/iu.test(ref)) return true;
    if (/(?:支持|最多|最少|上限|下限|可导出|每月|不超过|可用|导出\d)/u.test(ref)) return false;
    return /(?:第?\d+(?:页|章|节|行|条)|[a-z][a-z0-9]*[._:#/-]*\d+|(?:报告|记录|清单|手册|资料|文档|报价单|测试单|纪要)[号:#-]*\d+)(?:$|[，。,:;、)】\]])|《[^》]+》|[【[][^】\]]+[】\]]/iu.test(ref);
}
const judgement = /建议(?:优先)?(?:买入|购买|引入|签约|选定)|优先考虑|推荐|采购建议|领先|[甲乙AB]优|占优|优于|优先(?:采购|选择|选用)|更(?:好|优|快|慢|省|便宜|高|低|适合)|劣于|胜出|采购[甲乙AB]|直接采购|首选|推荐(?:采用|选择|方案|[甲乙AB])|建议(?:采购|选用|采用|选[甲乙AB])|应选|淘汰|性价比高/iu;
function isJudgement(content, allowSetting = false) {
    const normalized = content.normalize('NFKC').replace(/\s+/gu, '');
    const statement = allowSetting ? normalized.replace(/(最佳实践|[、与和])推荐(?:规则|配置)(?=[,。;、:]|同时命中|的优先级|$)/gu, '$1预设规则') : normalized;
    return judgement.test(statement.replace(/(?:不能|无法|不足以|尚不能|暂不)(?:据此)?(?:判定|判断|断言|确定|认定)(?:哪一方|哪方|谁|哪家|哪种方式|哪个方案|孰)(?:更快|更慢|更优|更适合|更好|更省|更便宜|更高|更低|优于谁|优孰劣)/gu, '待核实'));
}
function checkPriceDirection(label, fields, active, row) {
    const [left, right] = active;
    const a = Number(row['value' + left.suffix]), b = Number(row['value' + right.suffix]);
    const names = active.map((p)=>key(fields[p.name]));
    const aliases = new Map();
    for (const [i, p] of active.entries()){
        const marker = i === 0 ? '\uE000' : '\uE001';
        for (const alias of p.suffix === 'Own' ? [
            '我方',
            '本品',
            '自家'
        ] : p.suffix === 'A' ? [
            '甲',
            'a'
        ] : [
            '乙',
            'b'
        ])aliases.set(alias, marker);
    }
    if (names[0] !== names[1]) names.forEach((name, i)=>aliases.set(name, i === 0 ? '\uE000' : '\uE001'));
    const pattern = [
        ...aliases.keys()
    ].filter(Boolean).sort((x, y)=>y.length - x.length).map((name)=>/^[ab]$/u.test(name) ? '(?<![a-z])' + name + '(?![a-z])' : name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('|');
    const canonical = (text)=>key(text).replace(/[\uE000\uE001]/gu, '').replace(new RegExp(pattern, 'gu'), (name)=>aliases.get(name)).replace(/[“”「」『』《》]/gu, '').replace(/(?:方案|产品|竞品|供应商|厂商)?([\uE000\uE001])(?:方|方案|产品)?/gu, '$1');
    const direction = (marker)=>marker === '\uE000' ? Math.sign(a - b) : Math.sign(b - a);
    const fail = (reason)=>{
        throw new Error(label + ' ' + reason + '。同口径报价为 ' + fields[left.name] + ' ' + a + '、' + fields[right.name] + ' ' + b + '，请复核报价及推荐理由。');
    };
    const check = (subject, word)=>{
        const expected = /相同|相等|同价|持平|一样|一致/u.test(word) ? 0 : /贵|高/u.test(word) ? 1 : -1;
        if (direction(subject) !== expected) fail('价格判断与报价方向不符');
    };
    for (const text of [
        row.conclusion,
        row.followUp
    ]){
        if (!text) continue;
        const content = canonical(text);
        const direct = /([\uE000\uE001])(?:的)?(?:每月|每年|每台|月度|年度|同口径)?(?:含税价|报价|价格|价位|单价|费用|成本|总价|售价|月费|定价|价)?(?:(?:相较于?|相比于?|比|较|与|和)([\uE000\uE001])(?:的)?(?:报价|价格|单价|费用|成本|总价|月费|相比)?)?(?:明显|还|要|则|相对|反而|仍然|仍)?(?:更加|更为|更|较|最|略微|略|偏)?(便宜|贵|低于|高于|[低高](?=$|[\d.,。:;!?(、]|出|了|一些|一点|不少|很多|因此|所以)|实惠|省钱|持平|同价|相等|相同|一样|一致)/gu;
        for (const match of content.matchAll(direct))check(match[1], match[3]);
        for (const match of content.matchAll(/(?:价格|报价|单价|费用|成本|总价|月费)?(?:更|最|较)?(便宜|贵|低|高|实惠|省钱)(?:的|者|的一方)?(?:为|是|:)([\uE000\uE001])/gu))check(match[2], match[1]);
        if (a !== b && /(?:双方|两方|两家|两者)?(?:报价|价格|单价|总价)(?:相同|相等|一样|一致|持平)|双方同价/u.test(content)) fail('价格判断与报价方向不符');
        for (const sentence of content.split(/[。!?；;]/u)){
            const recommendation = /(?<![不勿未])(?:建议|推荐|优先|首选|应当|应|决定|直接|因此|所以)(?:优先)?(?:采购|选购|购买|选择|选用|采用|选|买|订购)?([\uE000\uE001])/gu;
            for (const match of sentence.matchAll(recommendation)){
                if (direction(match[1]) <= 0) continue;
                if (/功能|服务|性能|质量|兼容|安全|售后|保障|稳定|风险|可靠|合规|交付|周期|支持|满足|需求|迁移|时效|体验|能力|适配|认证|资质|综合|工期/u.test(content)) continue;
                fail('推荐了报价较高的一方，请说明价格以外的依据');
            }
        }
    }
}
export function checkComparisons(template, fields, rows, extra) {
    const active = parties.filter((p)=>fields[p.name]);
    const seen = new Map();
    const study = template.id === STUDY_ID;
    const winners = new Map();
    function validateRow(row, i) {
        const label = `comparisonRows[${i}]（第 ${i + 5} 行）`;
        const identities = new Set();
        for (const [j, left] of active.entries())for (const right of active.slice(j + 1)){
            if (key(fields[left.name]) !== key(fields[right.name])) continue;
            const distinct = [
                'version',
                'region'
            ].some((k)=>{
                const a = row[k + left.suffix], b = row[k + right.suffix];
                return !isMissing(a) && !isMissing(b) && key(a) !== key(b);
            });
            if (!distinct) throw new Error(`${label} 比较对象同名同范围，请明确双方的不同版本或地域。`);
        }
        const invalidStatuses = active.filter((p)=>row[p.status] === '已核实' && row['value' + p.suffix] == null);
        if (!study && invalidStatuses.length) {
            throw new Error(`${label} ${invalidStatuses.map((p)=>p.status).join('、')} 的“已核实”仅用于有原值的报价。能力项请填写支持、部分支持、不支持或待核实，待核实时留空 conclusion 并填写 followUp。`);
        }
        const comparable = active.map((p)=>{
            const get = (field)=>row[field + p.suffix];
            const identity = [
                fields[p.name],
                get('version'),
                get('region')
            ].map(key);
            const id = JSON.stringify(identity);
            if (identities.has(id)) throw new Error(`${label} 比较对象同名同范围，请补充各自版本或地域。`);
            identities.add(id);
            const status = study ? row['description' + p.suffix] : row[p.status];
            const evidence = row[p.evidence];
            const raw = get('value');
            if (raw != null && ![
                'string',
                'number'
            ].includes(typeof raw)) throw new Error(`${label} 计价原值必须是数值或文字。`);
            if (!study && !status && raw == null) throw new Error(`${label} 缺少 ${p.status} 或 value${p.suffix}。`);
            const known = !!status && !isMissing(status) || status === '已核实';
            const hasSource = comparisonSource(evidence) || comparisonSource(get('referenceId'));
            if (!study && (known || raw != null) && !hasSource) {
                throw new Error(`${label}.${p.evidence} 需提供可定位的资料编号、文件页码或链接，缺证时改为待核实。`);
            }
            const scope = JSON.stringify([
                ...identity,
                ...[
                    row.dimension,
                    row.criterion,
                    get('term'),
                    get('discount'),
                    get('unit'),
                    get('currency'),
                    get('effectiveDate'),
                    get('expiryDate')
                ].map(key)
            ]);
            const statement = JSON.stringify([
                key(status),
                key(raw)
            ]);
            const prior = seen.get(scope);
            if (prior && prior.status !== statement) throw new Error(`相同口径结论冲突，请复核第 ${prior.row}、${i + 5} 行。`);
            seen.set(scope, {
                row: i + 5,
                status: statement
            });
            return {
                known: known && hasSource,
                status,
                raw,
                get,
                source: key(comparisonSource(get('referenceId')) ? get('referenceId') : evidence),
                page: key(get('page'))
            };
        });
        const scope = JSON.stringify([
            key(row.dimension),
            key(row.criterion),
            ...identities
        ]);
        const winner = String(row.conclusion ?? '').match(/(?:方案|竞品)?([甲乙AB])(?:方)?(?:明显)?(?:优于|占优|更优|领先|胜出|优$)/iu)?.[1];
        if (winner) {
            const prior = winners.get(scope);
            if (prior && prior.winner !== winner) throw new Error(`同口径优劣判断冲突，请复核第 ${prior.row}、${i + 5} 行。`);
            winners.set(scope, {
                row: i + 5,
                winner
            });
        }
        const pricing = comparable.some((p)=>p.raw != null);
        const distinctSources = new Set(comparable.map((p)=>JSON.stringify([
                p.source,
                p.page
            ]))).size === comparable.length;
        const asOf = fields.checkedDate;
        const gaps = [];
        if (!distinctSources) gaps.push('各方独立证据或具体页码');
        if (!comparable.every((p)=>p.known)) gaps.push('各方核验状态及依据');
        if (pricing) {
            if (!comparable.every((p)=>!isMissing(p.get('version')))) gaps.push('各方报价对应的版本');
            if (!comparable.every((p)=>p.status === '已核实')) gaps.push('各方报价须标为已核实');
            if (!comparable.every((p)=>typeof p.raw === 'number' && p.raw >= 0)) gaps.push('非负数值报价');
            for (const field of [
                'unit',
                'term',
                'discount',
                'region',
                'currency',
                'effectiveDate',
                'expiryDate'
            ]){
                const first = comparable[0].get(field);
                if (isMissing(first) || !comparable.every((p)=>key(p.get(field)) === key(first))) gaps.push(sourceColumns.find((c)=>c.key === field).label);
            }
            if (!/^[a-z]{3}$/u.test(key(comparable[0].get('currency'))) || /^(?:xxx|tbd|unk|n\/a)$/u.test(key(comparable[0].get('currency')))) gaps.push('明确的三字母币种代码');
            if (typeof asOf !== 'number' || !comparable.every((p)=>{
                const start = p.get('effectiveDate'), end = p.get('expiryDate'), checked = p.get('checkedDate');
                return typeof start === 'number' && typeof end === 'number' && start <= asOf && asOf <= end && typeof checked === 'number' && checked >= start && checked <= asOf;
            })) gaps.push('逐方填写有效期内的核验日，汇总日不得早于核验日或超过有效期');
        }
        const verified = gaps.length === 0;
        const difference = new Set(comparable.map((p)=>key(pricing ? p.raw : p.status))).size > 1;
        if ((!verified || !difference) && (isJudgement(String(row.conclusion ?? '')) || isJudgement(String(row.followUp ?? ''), !study && !pricing))) {
            throw new Error(`${label} 缺少同口径的已核实差异，不能判断优劣或给出采购结论。${gaps.join('、')}`);
        }
        if (pricing && verified && active.length === 2) checkPriceDirection(label, fields, active, row);
        if (pricing && !verified) {
            const note = '按当前报价试算，暂不排名。请核实' + gaps.join('、');
            if (!String(row.followUp ?? '').includes(note)) row.followUp = [
                row.followUp,
                note
            ].filter(Boolean).join('。');
        }
        if (!verified && row.conclusion) {
            const reservation = !pricing && !study && !isMissing(row.followUp) && /不能[^。；]{0,30}(?:承诺|推断|认定)|(?:必须|尚需|需要)实测/u.test(String(row.conclusion));
            if (!reservation && !/试算|核实|核验|补充|缺|未定|待确认|未提供|无数据|待验证|待补|待定|不能判断|无法|暂不|未实测|无依据|待测|未明确/u.test(String(row.conclusion))) {
                throw new Error(`${label}.conclusion 依据或换算条件不全（${gaps.join('、')}），请清空 conclusion，将资料缺口和核实动作写入 followUp。`);
            }
            row.followUp = [
                row.followUp,
                '【待核实】' + row.conclusion
            ].filter(Boolean).join('\n');
            row.conclusion = null;
        }
    }
    const problems = [];
    for (const [i, row] of rows.entries()){
        try {
            validateRow(row, i);
        } catch (error) {
            if (!(error instanceof Error)) throw error;
            problems.push(error.message);
        }
    }
    if (problems.length) throw new Error(problems.slice(0, 20).join('\n') + (problems.length > 20 ? '\n另有 ' + (problems.length - 20) + ' 行，请按相同规则检查。' : ''));
    if (study) {
        const days = (extra.dailyRows ?? []).map((r)=>r.day);
        if (new Set(days).size !== days.length) throw new Error('dailyRows 的日号重复。');
        if (new Set(extra.usageRows.map((r)=>key(r.mode))).size !== 2) throw new Error('使用方式名称重复。');
        const issueRows = new Map();
        for (const [index, question] of (extra.questionRows ?? []).entries()){
            const id = key(question.id);
            const first = issueRows.get(id);
            if (first !== undefined) throw new Error('questionRows[' + index + '].id 与 questionRows[' + first + '].id 重复，请为待确认清单第 ' + (first + 6) + '、' + (index + 6) + ' 行分别指定唯一编号。');
            issueRows.set(id, index);
        }
        for (const row of extra.summaryRows)if (isJudgement([
            row.finding,
            row.nextStep
        ].join(' '))) throw new Error('五表调研底稿只记录观察与核实动作，采购建议需另行核实。');
    }
}
export function wrappedTextHeight(value, width) {
    const lines = String(value ?? '').split(/\r?\n/u).reduce((sum, line)=>{
        let units = 0;
        for (const character of line)units += character.charCodeAt(0) > 255 ? 2 : 1;
        return sum + Math.max(1, Math.ceil(units / Math.max(1, width - 2)));
    }, 0);
    return Math.min(409, lines <= 2 ? lines * 16 + 8 : lines * 17 + 16);
}
const sourceHeaders = [
    '比较维度',
    '比较口径',
    '对象',
    '证据定位',
    ...sourceColumns.map((c)=>c.label)
];
const optionalSourceKeys = [
    'effectiveDate',
    'plannedDate',
    'value',
    'unit',
    'term',
    'discount',
    'currency',
    'expiryDate'
];
export function refreshSourceLayout(sheet) {
    if (sheet.name() !== '资料与计价' || !sourceHeaders.every((label, i)=>sheet.cell(1, i + 1).value() === label)) return;
    const end = sheet.usedRange()?.endCell().rowNumber() ?? 1;
    if (end < 2 || end > 1501) return;
    const optional = sourceColumns.flatMap((col, i)=>optionalSourceKeys.includes(col.key) ? [
            i + 5
        ] : []);
    let empty = true;
    for(let r = 2; r <= end && empty; r++){
        empty = optional.every((c)=>{
            const cell = sheet.cell(r, c);
            return !cell.formula() && !String(cell.value() ?? '').trim();
        });
    }
    for (const c of optional)sheet.column(c).hidden(empty);
}
export function writeSources(sheet, fields, rows) {
    const header = sourceHeaders;
    const widths = [
        22,
        36,
        22,
        44,
        ...sourceColumns.map((c)=>c.width)
    ];
    const active = parties.filter((p)=>fields[p.name]);
    sheet.freezePanes('B2');
    header.forEach((label, i)=>{
        sheet.column(i + 1).width(widths[i]);
        sheet.cell(1, i + 1).value(label).style({
            bold: true,
            fill: '315A83',
            fontColor: 'FFFFFF',
            wrapText: true
        });
    });
    sheet.row(1).height(32);
    let index = 1;
    for (const row of rows)for (const p of active){
        const parts = [
            row.dimension,
            row.criterion,
            fields[p.name],
            row[p.evidence],
            ...sourceColumns.map((c)=>row[c.key + p.suffix])
        ];
        index++;
        sheet.row(index).height(Math.max(60, ...parts.map((value, i)=>wrappedTextHeight(value, widths[i]))));
        parts.forEach((value, i)=>{
            const cell = sheet.cell(index, i + 1);
            if (value != null) cell.value(value);
            cell.style({
                fill: index % 2 ? 'F4F8FC' : 'FFFFFF',
                wrapText: true,
                verticalAlignment: 'center',
                numberFormat: sourceColumns[i - 4]?.numberFormat ?? 'General'
            });
        });
    }
    refreshSourceLayout(sheet);
    sheet.range('A1:R' + index).autoFilter();
}
