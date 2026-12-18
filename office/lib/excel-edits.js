import { briefFields } from './excel-brief.js';
import { EXCEL_TEMPLATES } from './excel-templates.js';
import { contactDateRule, normalizeTemplateValue, writeCount } from './excel-generate.js';
import { checkRelease, releaseWarnings, checkSales, reviewColumns, salesColumns, salesWarnings, writeReleaseDependencies, writeReview, writeSales } from './excel-release.js';
import { letters, listRule } from './excel-export.js';
import { refreshSourceLayout, wrappedTextHeight } from './excel-comparison.js';
import { reconcileUsage } from './excel-study.js';
import { copySameWorkbookStyle } from './xlsx-style.js';
const supported = new Set([
    'releaseRows',
    'salesRows',
    'taskRows',
    'customerRows',
    'requirementRows'
]);
export function editedTemplate(sheet) {
    const def = EXCEL_TEMPLATES.find((t)=>supported.has(t.tableKey) && t.sheetName === sheet.name());
    if (!def || !def.columns.every((column, i)=>sheet.cell(4, i + 1).value() === column.label)) return;
    const blank = def.tableKey === 'requirementRows' && sheet.cell('A2').value() === '空白模板';
    const legacySales = def.tableKey === 'salesRows' && sheet.cell('G4').value() !== salesColumns[0].label;
    if (blank && sheet.cell('K4').value() === '证据核查') return {
        def,
        last: 4,
        legacySales
    };
    const end = Number(sheet.usedRange()?.endCell().address().match(/\d+$/u)?.[0] ?? 0);
    for(let n = 6; n <= Math.min(end, def.maxRows + 5); n++){
        if (sheet.cell('A' + n).formula()?.includes('"全表 "')) return {
            def,
            last: n - 1,
            legacySales
        };
    }
}
function normalizeDate(value, label) {
    if (typeof value === 'number') {
        if (!Number.isInteger(value) || value < 1 || value > 2958465 || value === 60) throw new Error(label + ' 请输入有效日期。');
        return value;
    }
    return normalizeTemplateValue(value, {
        valueType: 'date'
    }, label);
}
function readRows(sheet, def, last, edits) {
    const rows = [];
    for(let r = 5; r <= last; r++){
        const row = {};
        for (const [i, column] of def.columns.entries()){
            const cell = sheet.cell(r, i + 1);
            const label = `${sheet.name()}第 ${r} 行 ${cell.address()}（${column.label}）`;
            const sales = column.key === 'conversionRate';
            const source = sales && (cell.formula() || edits.has('G' + r)) ? sheet.cell('G' + r) : cell;
            if (sales && edits.has('D' + r) && edits.has('G' + r)) throw new Error(`${label} 与 G${r} 重复指定手填转化率。`);
            if (source.formula()) throw new Error(label + ' 含自定义公式，无法核实明细，请先核对原值。');
            const raw = source.value() ?? null;
            if (typeof raw === 'object' && raw !== null) throw new Error(label + ' 无法读取原值。');
            let value = raw;
            if (def.tableKey === 'releaseRows') {
                if (column.valueType === 'date' && typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(raw)) value = normalizeDate(raw, label);
                else if (column.key !== 'estimatedDays' && column.valueType !== 'date' && column.key !== 'requirementId') value = normalizeTemplateValue(raw, column, label);
                if (column.key === 'requirementId' && raw != null && typeof raw !== 'string') throw new Error(label + ' 任务编号须为文本。');
            } else if (column.valueType === 'date') value = normalizeDate(raw, label);
            else value = normalizeTemplateValue(raw, def.tableKey === 'requirementRows' ? {
                ...column,
                required: false
            } : column, label);
            if (!sales && raw !== value) cell.value(value ?? undefined);
            row[column.key] = value;
        }
        rows.push(row);
    }
    return rows;
}
function filter(sheet, ref) {
    const node = sheet._node;
    const prior = node?.children.find((n)=>n.name === 'autoFilter');
    if (prior) prior.attributes.ref = ref;
    else sheet.range(ref).autoFilter();
}
function requirements(sheet, t, last, edits, summary) {
    const columns = [
        ...t.def.columns,
        reviewColumns[0]
    ];
    if (last === 4) return;
    if (last > t.last) {
        if (t.last >= 5) for (const c of [
            'A',
            'G',
            'H',
            'I',
            'J'
        ]){
            const cell = sheet.cell(c + (t.last + 1));
            if (!edits.has(cell.address()) && cell.formula()) cell.value(undefined);
        }
        for(let r = t.last + 1; r <= last; r++){
            if (!t.def.columns.some((_, i)=>String(sheet.cell(r, i + 1).value() ?? '').trim())) throw new Error(`第 ${r} 行为空，请从第 ${t.last + 1} 行连续补录需求。`);
            sheet.row(r).height(t.def.rowHeight ?? 64);
            for (const [i, column] of columns.entries()){
                const cell = sheet.cell(r, i + 1);
                if (r !== 5) copySameWorkbookStyle(sheet.cell(5, i + 1), cell);
                if (column.allowedValues) cell.dataValidation(listRule(column.allowedValues, !column.required));
            }
        }
        if (t.last === 4) sheet.cell('A2').value('验收记录');
        filter(sheet, `A4:K${last}`);
    }
    const rows = readRows(sheet, t.def, last, edits);
    writeReview(sheet, rows, false, columns);
    const pending = rows.filter((row)=>t.def.columns.some((c)=>c.required && row[c.key] == null)).length;
    summary.push(`已核查 ${rows.length} 行验收记录并更新证据核查、下拉选项和汇总。` + (pending ? `其中 ${pending} 行待补必填项。` : ''));
}
export function validateEditedTemplate(sheet, t, edits, summary) {
    if (sheet.name() === '使用方式' && sheet.cell('A1').value() === '使用方式与逐日核对' && sheet.cell('B48').formula()?.includes('B18:B47')) {
        for (const addr of edits.keys())if (/^(?:[E-L][56]|[BC]48)$/u.test(addr)) throw new Error(addr + ' 是计点核对公式，请填写计点参数或逐日明细。');
        if (sheet.cell('H4').value() === '对账结果') {
            for (const c of [
                'K4',
                'L4',
                'K5',
                'K6',
                'L5',
                'L6'
            ])if (sheet.cell(c).value() != null || sheet.cell(c).formula()) throw new Error(c + ' 已有内容，无法安全增加独立明细核对。');
            reconcileUsage(sheet);
        }
        summary.push('独立核对只统计直接录入的逐日数值，自动推导天数不计入覆盖。');
    }
    const comparison = !t && EXCEL_TEMPLATES.find((d)=>d.tableKey === 'comparisonRows' && d.sheetName === sheet.name() && d.columns.slice(0, 2).every((c, i)=>sheet.cell(4, i + 1).value() === c.label));
    const overview = [
        '版本规划说明',
        '竞品研究结论'
    ].includes(sheet.name()) && sheet.cell('A1').value() && sheet.range('A1:B1').merged();
    if (t?.def.tableKey === 'releaseRows' || comparison || overview) {
        for (const address of edits.keys()){
            const cell = sheet.cell(address), r = cell.rowNumber(), col = cell.columnNumber();
            const value = cell.value();
            if (typeof value !== 'string' || (overview ? col !== 2 || r < 2 || r > 6 : r < 5)) continue;
            if (overview && !briefFields(sheet.name() === '版本规划说明').some((f)=>f.label === sheet.cell(r, 1).value())) continue;
            const width = overview ? 78 : sheet.column(col).width() ?? 22;
            const need = Math.ceil(wrappedTextHeight(value, width) * (overview ? 1.3 : 1));
            sheet.row(r).height(Math.min(409, Math.max(sheet.row(r).height() ?? 0, need)));
        }
    }
    if (!t) return refreshSourceLayout(sheet);
    const { def } = t;
    let last = t.last;
    for (const address of edits.keys()){
        const [, col, n] = /^([A-Z]+)(\d+)$/u.exec(address);
        const r = Number(n);
        if (r === 4 && col.length === 1 && col <= 'S') throw new Error(`${sheet.name()}!${address} 是模板表头，修改后无法核查，请保留原表头。`);
        if (r < 5 || col.length > 1) continue;
        if (def.tableKey === 'requirementRows' && col <= 'K') {
            if (col === 'K') throw new Error(address + ' 是证据核查公式，请填写验收证据及核验记录。');
            if (r > def.maxRows + 4) throw new Error('需求记录超出模板行数上限。');
            last = Math.max(last, r);
            continue;
        }
        const width = def.tableKey === 'salesRows' ? 'H' : def.tableKey === 'releaseRows' ? 'S' : letters(def.columns.length);
        if (col <= width && r > last) throw new Error(`${sheet.name()}!${address} 超出明细范围，请勿覆盖合计或在合计后补录。`);
        if (def.tableKey === 'salesRows' && col === 'H') throw new Error(address + ' 是转化率来源公式，请填写原始数据。');
        if (def.tableKey === 'releaseRows' && col >= 'P' && col <= 'S' && !(col === 'P' && sheet.cell(address).value() == null)) throw new Error(address + ' 是规划核查公式，请填写原始数据。');
    }
    if (def.tableKey === 'requirementRows') return requirements(sheet, t, last, edits, summary);
    const rows = readRows(sheet, def, last, edits);
    if (def.tableKey === 'releaseRows') {
        checkRelease(rows, true);
        for (const [i, row] of rows.entries()){
            for (const [col, key] of [
                [
                    'A',
                    'requirementId'
                ],
                [
                    'C',
                    'version'
                ],
                [
                    'L',
                    'planningCategory'
                ],
                [
                    'N',
                    'predecessorId'
                ]
            ]){
                const cell = sheet.cell(col + (5 + i));
                if ((cell.value() ?? null) !== row[key]) cell.value(row[key] ?? undefined);
            }
        }
        writeReleaseDependencies(sheet, rows);
        const noteWidth = [
            ...def.columns,
            ...reviewColumns
        ].slice(5).reduce((sum, c)=>sum + c.width, 0);
        sheet.row(3).height(Math.max(sheet.row(3).height() ?? 48, wrappedTextHeight(String(sheet.cell('F3').value() ?? ''), noteWidth)));
        summary.push(...releaseWarnings(rows));
        summary.push('已检查任务编号重复、执行状态和循环依赖。直接与间接前置风险见 R 列，S 列保留承诺及风险标记，原批准状态见 M 列。');
    } else if (def.tableKey === 'salesRows') {
        checkSales(rows);
        if (t.legacySales) {
            for(let r = 4; r <= last; r++)for (const col of [
                'G',
                'H'
            ]){
                const cell = sheet.cell(col + r);
                if ((cell.value() != null || cell.formula()) && !edits.has(cell.address())) throw new Error(cell.address() + ' 已有内容，无法安全增加手填率和来源列。');
                copySameWorkbookStyle(sheet.cell((col === 'G' ? 'D' : 'A') + r), cell);
            }
            salesColumns.forEach((column, i)=>{
                sheet.cell(4, i + 7).value(column.label);
                sheet.column(i + 7).width(column.width);
            });
            filter(sheet, `A4:H${last}`);
        }
        writeSales(sheet, rows);
        summary.push('已核查各区域的成交数和有效线索数，按每区一行更新区域均值与总体转化率。', ...salesWarnings(rows));
    } else {
        if (def.tableKey === 'customerRows') rows.forEach((_, i)=>sheet.cell('D' + (i + 5)).dataValidation(contactDateRule(i + 5)));
        const task = def.tableKey === 'taskRows';
        for (const [i, row] of rows.entries())if (task && row.startDate != null && row.endDate != null && row.endDate < row.startDate) throw new Error(`第 ${i + 5} 行结束日期不得早于开始日期。`);
        writeCount(sheet, last + 1, rows.filter((r)=>r[def.columns[0].key] == null).length, task);
    }
}
