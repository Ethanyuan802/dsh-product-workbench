import { wrappedTextHeight } from './excel-comparison.js';
export function briefFields(plan) {
    return [
        [
            'businessContext',
            '客户任务与业务影响'
        ],
        [
            'currentState',
            plan ? '已有进展与当前困难' : '现行做法与比较范围'
        ],
        [
            'keyFinding',
            plan ? '本版拟交付的能力' : '关键差异与判断'
        ],
        [
            'tradeoff',
            plan ? '优先顺序与取舍' : '对产品选择的影响'
        ],
        [
            'nextAction',
            plan ? '下一阶段启动条件' : '验证安排与选择依据'
        ]
    ].map(([key, label])=>({
            key,
            label,
            placement: 'overview',
            valueType: 'text',
            maxLength: 180
        }));
}
export function writeBrief(sheet, title, plan, fields) {
    const name = plan ? '版本规划说明' : '竞品研究结论';
    sheet.name(name);
    sheet.column(1).width(27);
    sheet.column(2).width(100);
    const base = {
        fontFamily: 'Microsoft YaHei',
        fontSize: 12,
        wrapText: true,
        verticalAlignment: 'center',
        horizontalAlignment: 'left'
    };
    sheet.range('A1:B1').merged(true);
    sheet.cell('A1').value(title).style({
        ...base,
        fill: '193D5C',
        fontSize: 17,
        fontColor: 'FFFFFF',
        bold: true,
        horizontalAlignment: 'center'
    });
    sheet.row(1).height(Math.max(48, wrappedTextHeight(title, 76) * 1.55));
    let row = 2;
    for (const f of briefFields(plan)){
        const text = fields[f.key];
        if (typeof text !== 'string' || !text.trim()) continue;
        const focus = f.key === 'keyFinding';
        sheet.cell(row, 1).value(f.label).style({
            ...base,
            fill: focus ? '146A68' : '315A83',
            fontColor: 'FFFFFF',
            bold: true,
            horizontalAlignment: 'center'
        });
        sheet.cell(row, 2).value(text).style({
            ...base,
            fill: focus ? 'E2F3F0' : row % 2 ? 'F0F5F9' : 'FAFCFE',
            fontColor: focus ? '105350' : '21384A',
            bold: focus
        });
        sheet.row(row).height(Math.max(60, Math.ceil(wrappedTextHeight(text, 78) * 1.3)));
        row++;
    }
    sheet.freezePanes('A2');
}
