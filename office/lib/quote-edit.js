import { getExcelTemplate, LEGACY_OPERATOR_COMPETITOR_TEMPLATE_ID, OPERATOR_COMPETITOR_TEMPLATE_ID } from './excel-templates.js';
import { parties, sourceColumns, checkComparisons } from './excel-comparison.js';
import { normalizeTemplateValue } from './excel-generate.js';
export function priceLine(fields, row) {
    const active = parties.filter((p)=>fields[p.name] && row['value' + p.suffix] != null);
    return active.map(({ name, suffix: k })=>[
            fields[name],
            row['value' + k],
            row['currency' + k],
            row['unit' + k],
            row['term' + k]
        ].filter((v)=>v != null && v !== '').join(' ')).join('\n');
}
export const priceHeader = '报价与单位（详见资料与计价）';
export function quoteChecker(sheets) {
    const main = sheets.find((s)=>[
            '竞品对比',
            '产品与竞品对比'
        ].includes(s.name()));
    const detail = sheets.find((s)=>s.name() === '资料与计价');
    if (!main || main.cell('A4').value() !== '比较维度') return;
    const id = main.name() === '产品与竞品对比' ? LEGACY_OPERATOR_COMPETITOR_TEMPLATE_ID : main.cell('A3').value() === '研究范围' ? OPERATOR_COMPETITOR_TEMPLATE_ID : 'pm-competitor-matrix-v1';
    const def = getExcelTemplate(id);
    const hasB = main.cell('E3').value() === '竞品 B';
    const columns = def.columns.filter((c)=>hasB || ![
            'competitorBStatus',
            'evidenceB'
        ].includes(c.key));
    if (main.cell('B4').value() !== columns[1].label || main.cell(4, 1 + columns.findIndex((c)=>c.key === 'conclusion')).value() !== '已核实差异') return;
    const priceCol = columns.length + 1;
    const printed = main.cell(4, priceCol).value() === priceHeader;
    let end = 6;
    const max = Math.min(def.maxRows + 5, main.usedRange()?.endCell().rowNumber() ?? 5);
    while(end <= max && !main.cell('A' + end).formula()?.includes('"全表 "'))end++;
    return (writes, summary)=>{
        if (!writes.has(main) && !(detail && writes.has(detail))) return;
        const read = (sheet, r, c)=>{
            const cell = sheet.cell(r, c), v = cell.value() ?? null;
            if (cell.formula() || v !== null && typeof v === 'object') throw new Error(sheet.name() + '!' + cell.address() + ' 无法确认原值，请保留可核对的普通值。');
            return v;
        };
        if (end > max || !main.cell('A' + end).formula()?.includes('"全表 "')) throw new Error('请保持原有比较行与资料明细的对应关系，扩行请重新生成对比矩阵。');
        for (const addr of writes.get(main)?.keys() ?? []){
            const cell = main.cell(addr);
            if (cell.rowNumber() === 4 || cell.rowNumber() >= end || printed && cell.columnNumber() === priceCol) throw new Error(addr + ' 为模板表头、汇总或派生报价，请编辑对应明细。');
        }
        const fields = {};
        for (const field of def.fields){
            if (field.key === 'competitorB' && !hasB) continue;
            for (const r of [
                3,
                2
            ])for(let c = 1; c <= columns.length; c += 2){
                if (main.cell(r, c).value() !== field.label) continue;
                const raw = read(main, r, c + 1);
                fields[field.key] = field.valueType === 'date' && typeof raw === 'number' ? raw : normalizeTemplateValue(raw, field, '汇总栏 ' + field.label);
                if (fields[field.key] !== raw) main.cell(r, c + 1).value(fields[field.key] ?? undefined);
            }
            if (field.required && !fields[field.key]) throw new Error('请保留并填写 ' + field.label);
        }
        const active = parties.filter((p)=>fields[p.name]);
        if (detail) for (const addr of writes.get(detail)?.keys() ?? []){
            const cell = detail.cell(addr);
            if (cell.rowNumber() === 1 || cell.rowNumber() > 1 + (end - 5) * active.length) throw new Error('资料与计价!' + addr + ' 不在当前比较明细内。');
        }
        const rows = [];
        for(let r = 5; r < end; r++){
            const row = {};
            for (const [j, col] of columns.entries()){
                const raw = read(main, r, j + 1);
                row[col.key] = /Status$/u.test(col.key) && typeof raw === 'number' ? raw : normalizeTemplateValue(raw, col, '竞品第 ' + r + ' 行 ' + col.label);
            }
            if (detail) for (const [j, p] of active.entries()){
                const n = 2 + (r - 5) * active.length + j;
                for (const [k, expected] of [
                    row.dimension,
                    row.criterion,
                    fields[p.name],
                    row[p.evidence]
                ].entries()){
                    const cell = detail.cell(n, k + 1);
                    if (read(detail, n, k + 1) !== (expected ?? null)) {
                        throw new Error('资料与计价!' + cell.address() + ' 与对比矩阵第 ' + r + ' 行不匹配，请在同批操作中核对两表的维度、口径、对象和出处。');
                    }
                }
                for (const [k, col] of sourceColumns.entries()){
                    const key = col.key + p.suffix, cell = detail.cell(n, k + 5);
                    if (detail.cell(1, k + 5).value() !== col.label) {
                        if (detail.cell(1, k + 5).value() == null) continue;
                        throw new Error('无法识别计价字段 ' + col.label + '，请核对原表。');
                    }
                    const raw = read(detail, n, k + 5);
                    row[key] = col.valueType === 'date' && typeof raw === 'number' ? raw : normalizeTemplateValue(raw, col, '资料与计价!' + cell.address());
                    if (row[key] !== raw) cell.value(row[key] ?? undefined);
                }
                if (typeof row[p.status] === 'number' && row[p.status] !== row['value' + p.suffix]) throw new Error('第 ' + r + ' 行原值与资料表报价不一致，请核对两处原值。');
                if (row[p.status] === '已核实' && row['value' + p.suffix] == null) throw new Error('第 ' + r + ' 行缺少已核实报价。');
            }
            rows.push(row);
        }
        checkComparisons(def, fields, rows, {});
        rows.forEach((row, i)=>{
            for (const key of [
                'conclusion',
                'followUp'
            ]){
                const n = columns.findIndex((c)=>c.key === key);
                if (n >= 0) main.cell(i + 5, n + 1).value(row[key] ?? undefined);
            }
            if (printed) main.cell(i + 5, priceCol).value(priceLine(fields, row));
        });
        summary.push('已复核 ' + rows.length + ' 行比较口径、证据定位与结论，原始凭据真实性仍需人工确认。');
    };
}
