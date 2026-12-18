import { issueStatuses, STUDY_ID, studyTemplate } from './excel-comparison.js';
import { formula, letters, listRule, validation } from './excel-export.js';
const accent = '315A83';
const plain = {
    fill: 'FFFFFF',
    fontFamily: 'Microsoft YaHei',
    fontSize: 11,
    wrapText: true,
    verticalAlignment: 'center'
};
const heading = {
    ...plain,
    fill: accent,
    fontColor: 'FFFFFF',
    bold: true
};
const highlight = {
    ...plain,
    fill: 'E3EFF8',
    bold: true
};
function section(sheet, row, end, text, style = highlight, height = 28) {
    sheet.range('A' + row + ':' + letters(end) + row).merged(true);
    sheet.row(row).height(height);
    sheet.cell('A' + row).value(text).style(style);
}
function line(sheet, row, values, style = plain, height = 25) {
    sheet.row(row).height(height);
    values.forEach((value, i)=>sheet.cell(row, i + 1).value(value ?? undefined).style(style));
}
function setup(sheet, widths, title, freeze) {
    widths.forEach((width, i)=>sheet.column(i + 1).width(width));
    section(sheet, 1, widths.length, title, heading, 34);
    sheet.freezePanes(freeze);
}
export function writeIntro(sheet, title, fields, period) {
    setup(sheet, [
        22,
        32,
        22,
        32,
        26
    ], title, 'A2');
    for (const [i, [label, value]] of [
        [
            '研究范围',
            fields.scope
        ],
        [
            '计划期间',
            period
        ],
        [
            '汇总日',
            fields.checkedDate
        ],
        [
            '方案甲',
            fields.competitorA
        ],
        [
            '方案乙',
            fields.competitorB
        ],
        [
            '数据说明',
            fields.dataNote
        ]
    ].entries()){
        sheet.cell(i + 3, 1).value(label).style(highlight);
        sheet.row(i + 3).height(i === 5 ? 56 : 30);
        sheet.range('B' + (i + 3) + ':E' + (i + 3)).merged(true);
        sheet.cell(i + 3, 2).value(value ?? undefined).style(plain);
    }
    sheet.cell('B5').style({
        numberFormat: 'yyyy-mm-dd',
        horizontalAlignment: 'left'
    });
    section(sheet, 10, 5, '生成记录');
    section(sheet, 11, 5, 'office_generate_workbook  ·  ' + STUDY_ID, plain);
    const instructions = [
        '说明取自 fields，汇总日仅表示本次整理日期。',
        '对比矩阵取自 comparisonRows，依据不足时只列待核实事项。',
        '使用方式取自 usageRows，逐日分布按整天推导。dailyRows 可填入独立明细，图表随明细更新。',
        '待确认清单取自 questionRows，按状态列自动统计。',
        '结论摘要取自 summaryRows，状态变化后请复核观察与下一步。'
    ];
    instructions.forEach((text, i)=>section(sheet, 12 + i, 5, i + 1 + '  ' + text, plain, 34));
}
export function reconcileUsage(sheet, initial) {
    sheet.cell('H4').value('核对范围与结果').style(heading);
    sheet.range('H4:J4').merged(true);
    sheet.cell('K4').value('独立明细（天）').style(heading);
    sheet.cell('L4').value('独立差额（点）').style(heading);
    sheet.cell('A8').value('第 1 至 30 天默认连续推导。直接填入的逐日数值计入独立明细，含零值。逐日合计包含推导，独立差额只比较有独立明细的日期。');
    for (const [j, col] of [
        'B',
        'C'
    ].entries()){
        const r = 5 + j;
        const data = initial?.[j];
        const rows = Array.from({
            length: 30
        }, (_, i)=>18 + i);
        const literal = (i)=>`AND(ISNUMBER(${col}${i}),NOT(_xlfn.ISFORMULA(${col}${i})))`;
        const count = rows.map((i)=>`IF(${literal(i)},1,0)`).join('+');
        const delta = rows.map((i)=>`IF(${literal(i)},${col}${i}-IF(A${i}<=C${r},B${r}*D${r},0),0)`).join('+');
        const valid = !!data && typeof data.diff === 'number' && data.days <= 30;
        const change = valid && data.covered ? data.diff : '待确认';
        const status = !data || typeof data.diff !== 'number' ? '待确认' : data.days > 30 ? '超出30天' : !data.covered ? '纯推导（独立数据 0/30 天）' : (data.covered === 30 ? '完整核对' : '部分核对') + `（独立数据 ${data.covered}/30 天）` + (data.diff === 0 ? '，合计一致' : `，相差${Math.abs(data.diff)}点`);
        const write = (address, expr, cache)=>{
            if (initial) formula(sheet, address, expr, cache);
            else sheet.cell(address).formula(expr);
        };
        write('K' + r, `IF(ISNUMBER(${col}48),${count},"待确认")`, data?.complete ? data.covered : '待确认');
        write('L' + r, `IF(OR(NOT(ISNUMBER(G${r})),C${r}>30,K${r}=0),"待确认",ROUND(${delta},10))`, change);
        const coverage = `IF(K${r}=30,"完整核对","部分核对")&"（独立数据 "&K${r}&"/30 天）"&IF(L${r}=0,"，合计一致","，相差"&ABS(L${r})&"点")`;
        write('H' + r, `IF(NOT(ISNUMBER(G${r})),"待确认",IF(C${r}>30,"超出30天",IF(K${r}=0,"纯推导（独立数据 0/30 天）",${coverage})))`, status);
        sheet.row(r).height(48);
        for (const c of [
            'K',
            'L'
        ])sheet.cell(c + r).style(plain);
    }
}
function usage(sheet, usage, daily) {
    setup(sheet, [
        22,
        14,
        14,
        17,
        15,
        13,
        13,
        13,
        13,
        13,
        13,
        13
    ], '使用方式与逐日核对', 'A5');
    section(sheet, 2, 12, '各方式独立计点，互斥使用，不作跨方式合计。整天点数 = 实例数 × 持续天数 × 每实例每天点数。', plain);
    line(sheet, 4, [
        '使用方式',
        '实例数',
        '持续天数',
        '每日每实例点数',
        '单模式点数',
        '逐日合计',
        '差额（点）',
        '对账结果'
    ], heading, 36);
    const points = [
        [],
        []
    ];
    const results = [];
    const overrides = new Map(daily.map((row)=>[
            row.day,
            row
        ]));
    const names = usage.map((row)=>String(row.mode));
    section(sheet, 8, 12, '', plain, 36);
    section(sheet, 9, 12, '天数不足整天或缺少计点参数时，保留待确认。峰值日显示最早达到峰值的日期。', plain, 32);
    section(sheet, 11, 12, '逐日峰值');
    section(sheet, 16, 12, '逐日明细与分布图');
    line(sheet, 17, [
        '日号',
        '方式 A 点数',
        '方式 B 点数'
    ], heading, 28);
    for(let i = 1; i <= 30; i++){
        const r = 17 + i;
        sheet.row(r).height(17);
        sheet.cell('A' + r).value(i).style(plain).dataValidation(validation('日号须为 1 至 30 的整数，且不能重复。', {
            type: 'whole',
            operator: 'between',
            formula1: '1',
            formula2: '30'
        }));
    }
    line(sheet, 48, [
        '逐日合计',
        null,
        null
    ], highlight);
    const daysInPeriod = Array.from({
        length: 30
    }, (_, i)=>i + 1);
    const coverage = daysInPeriod.map((day)=>`COUNTIF($A$18:$A$47,${day})<>1`).join(',');
    for (const [j, row] of usage.entries()){
        const r = 5 + j, col = j ? 'C' : 'B';
        line(sheet, r, [
            row.mode,
            row.instances,
            row.days,
            row.dailyPoints,
            null,
            null,
            null,
            null
        ], plain, 36);
        const instances = Number(row.instances), days = Number(row.days), rate = Number(row.dailyPoints);
        const valid = [
            row.instances,
            row.days,
            row.dailyPoints
        ].every((v)=>typeof v === 'number') && Number.isInteger(days);
        const initial = valid ? instances * days * rate : '待确认';
        sheet.cell('B' + r).dataValidation(validation('实例数须为非负整数。', {
            type: 'whole',
            operator: 'greaterThanOrEqual',
            formula1: '0'
        }));
        for (const c of [
            'C',
            'D'
        ])sheet.cell(c + r).dataValidation(validation('请输入非负数，未知请留空。', {
            type: 'decimal',
            operator: 'greaterThanOrEqual',
            formula1: '0'
        }));
        formula(sheet, 'E' + r, `IF(COUNT(B${r}:D${r})<>3,"待确认",IF(OR(MIN(B${r}:D${r})<0,INT(B${r})<>B${r},INT(C${r})<>C${r}),"待确认",B${r}*C${r}*D${r}))`, initial);
        sheet.cell('E' + r).style(highlight);
        sheet.cell('H' + r).style({
            horizontalAlignment: 'center'
        });
        for(let day = 1; day <= 30; day++){
            const addr = col + (day + 17);
            const override = overrides.get(day);
            const actual = override?.[j ? 'pointsB' : 'pointsA'];
            const value = actual ?? (valid ? day <= days ? instances * rate : 0 : '');
            points[j].push(value);
            sheet.cell(addr).style({
                ...plain,
                fill: actual != null ? 'FFF3CF' : day % 2 ? 'F4F8FC' : 'FFFFFF'
            });
            if (actual == null) formula(sheet, addr, `IF(ISNUMBER($E$${r}),IF($A${day + 17}<=$C$${r},$B$${r}*$D$${r},0),"")`, value);
            else sheet.cell(addr).value(actual);
            sheet.cell(addr).dataValidation(validation('每日点数应为非负数。', {
                type: 'decimal',
                operator: 'greaterThanOrEqual',
                formula1: '0'
            }));
        }
        const range = col + '18:' + col + '47';
        const subtotal = points[j].every((v)=>typeof v === 'number') ? points[j].reduce((a, b)=>a + Number(b), 0) : '待确认';
        const diff = typeof subtotal === 'number' && typeof initial === 'number' ? Number((subtotal - initial).toFixed(10)) : '待确认';
        formula(sheet, col + 48, `IF(OR(COUNT($A$18:$A$47)<>30,${coverage},COUNT(${range})<>30,MIN(${range})<0),"待确认",SUM(${range}))`, subtotal);
        formula(sheet, 'F' + r, col + 48, subtotal);
        formula(sheet, 'G' + r, `IF(COUNT(E${r}:F${r})=2,ROUND(F${r}-E${r},10),"待确认")`, diff);
        const independentlyEntered = daily.filter((d)=>d[j ? 'pointsB' : 'pointsA'] != null);
        const independentDelta = typeof diff === 'number' && days <= 30 ? Number(independentlyEntered.reduce((sum, d)=>sum + (Number(d[j ? 'pointsB' : 'pointsA']) - (Number(d.day) <= days ? instances * rate : 0)), 0).toFixed(10)) : diff;
        results.push({
            covered: independentlyEntered.length,
            diff: independentDelta,
            days,
            complete: typeof subtotal === 'number'
        });
        sheet.range('H' + r + ':J' + r).merged(true);
        const vals = points[j].map(Number), max = Math.max(...vals);
        const peak = typeof subtotal !== 'number' ? '待确认' : max === 0 ? '无消耗' : `第 ${vals.indexOf(max) + 1} 天，${max} 点`;
        sheet.range('B' + (12 + j) + ':F' + (12 + j)).merged(true);
        sheet.cell('A' + (12 + j)).style(plain);
        formula(sheet, 'A' + (12 + j), 'A' + r, names[j]);
        const peakDates = daysInPeriod.map((day)=>`IF(${col}${day + 17}=MAX(${range}),$A${day + 17},31)`).join(',');
        formula(sheet, 'B' + (12 + j), `IF(NOT(ISNUMBER(${col}48)),"待确认",IF(MAX(${range})=0,"无消耗","第 "&MIN(${peakDates})&" 天，"&MAX(${range})&" 点"))`, peak);
        sheet.row(12 + j).height(24);
    }
    reconcileUsage(sheet, results);
    return {
        points,
        names
    };
}
function detail(sheet, tableKey, rows) {
    const def = studyTemplate.additionalTables.find((t)=>t.tableKey === tableKey);
    const question = tableKey === 'questionRows', header = question ? 5 : 4;
    const n = def.columns.length;
    setup(sheet, def.columns.map((c)=>c.width), sheet.name(), question ? 'B6' : 'A5');
    section(sheet, 2, n, question ? '状态变更后汇总自动更新。检查列会标出粘贴的非法值。' : '以下为调研记录，待确认事项变化时请复核相应观察。', plain, 30);
    line(sheet, header, def.columns.map((c)=>c.label), heading, 32);
    if (question) {
        sheet.column(7).width(14);
        sheet.cell('G5').value('状态检查').style(heading);
    }
    if (!rows.length) {
        section(sheet, header + 1, n, '暂无记录', plain);
        return;
    }
    const check = `F6:F${rows.length + 5}`;
    const clauses = issueStatuses.map((s)=>`COUNTIF(${check},"${s}")`);
    const blank = `COUNTBLANK(${check})`;
    if (question) {
        const labels = [
            ...issueStatuses,
            '未填写',
            '异常'
        ];
        const expressions = [
            ...clauses,
            blank,
            `(ROWS(${check})-${clauses.join('-')}-${blank})`
        ];
        section(sheet, 3, 7, '', highlight, 36);
        const counts = labels.map((s, i)=>i === 5 ? rows.filter((r)=>!r.status).length : rows.filter((r)=>r.status === s).length);
        formula(sheet, 'A3', `"共 "&ROWS(${check})&" 项"&` + labels.map((s, i)=>`"   ${s} "&${expressions[i]}`).join('&'), '共 ' + rows.length + ' 项' + labels.map((s, i)=>'   ' + s + ' ' + counts[i]).join(''));
    }
    rows.forEach((row, i)=>{
        const r = header + i + 1;
        const height = Math.max(42, ...def.columns.map((c)=>Math.ceil(String(row[c.key] ?? '').length * 2 / (c.width - 2)) * 18 + 10));
        line(sheet, r, def.columns.map((c)=>row[c.key]), {
            ...plain,
            fill: i % 2 ? 'F4F8FC' : 'FFFFFF'
        }, Math.min(height, 409));
        if (question) {
            sheet.cell('F' + r).dataValidation(listRule(issueStatuses));
            sheet.cell('G' + r).style(plain);
            formula(sheet, 'G' + r, `IF(F${r}="","未填写",IF(OR(${issueStatuses.map((s)=>`F${r}="${s}"`).join(',')}),"","状态异常"))`, row.status ? '' : '未填写');
        }
    });
    sheet.range('A' + header + ':' + letters(n + (question ? 1 : 0)) + (header + rows.length)).autoFilter();
}
export function studySheets(workbook, extra) {
    const chart = usage(workbook.addSheet('使用方式'), extra.usageRows, extra.dailyRows);
    detail(workbook.addSheet('待确认清单'), 'questionRows', extra.questionRows);
    detail(workbook.addSheet('结论摘要'), 'summaryRows', extra.summaryRows);
    return chart;
}
