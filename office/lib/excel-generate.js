import { writeBrief } from './excel-brief.js';
import { priceLine, priceHeader } from './quote-edit.js';
import path from 'node:path';
import XlsxPopulate from 'xlsx-populate';
import { EXCEL_TEMPLATES, getExcelTemplate } from './excel-templates.js';
const HEADER_ROW = 4;
const DATA_START_ROW = 5;
const XLSX_EXT = '.xlsx';
const NULL_CHARACTER = String.fromCharCode(0);
import { checkComparisons, STUDY_ID, writeSources, parties, wrappedTextHeight } from './excel-comparison.js';
import { finish, letters, listRule, validation, formula } from './excel-export.js';
import { checkRelease, releaseWarnings, checkSales, reviewColumns, salesColumns, salesWarnings, scheduleValidation, writeReview, writeSales } from './excel-release.js';
import { studySheets, writeIntro } from './excel-study.js';
function isRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function assertString(value, label) {
    if (typeof value !== 'string' || !value.trim()) {
        throw new Error(`${label} required`);
    }
    return value.trim();
}
function optionalString(value, label) {
    if (value === undefined || value === null) {
        return undefined;
    }
    if (typeof value !== 'string') {
        throw new Error(`${label} must be a string`);
    }
    const trimmed = value.trim();
    return trimmed || undefined;
}
function assertCellValue(value, label) {
    if (value === null || typeof value === 'string' || typeof value === 'number' && Number.isFinite(value) || typeof value === 'boolean') {
        return value;
    }
    throw new Error(`${label} must be a string, number, boolean, or null`);
}
export function normalizeTemplateValue(value, rules, label) {
    if (value === undefined || value === null || typeof value === 'string' && !value.trim()) {
        if (rules.required) {
            throw new Error(`${label} required`);
        }
        return null;
    }
    if (rules.valueType === 'text' && (typeof value !== 'string' || !value.trim())) {
        throw new Error(`${label} must be non-empty text`);
    }
    if (typeof value === 'string' && rules.maxLength !== undefined) {
        if (Array.from(value).length > rules.maxLength || value.split(/\r\n|\n|\r/u).length > 6) throw new Error(label + ' 请概括为不超过 ' + rules.maxLength + ' 字、6 行的业务说明，细节保留在明细表。');
    }
    if (rules.allowedValues && !rules.allowedValues.includes(String(value))) {
        throw new Error(`${label} must be one of: ${rules.allowedValues.join(', ')}`);
    }
    if (rules.valueType === 'number') {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
            throw new Error(`${label} must be a finite number`);
        }
        if (rules.integer && !Number.isSafeInteger(value)) throw new Error(`${label} 必须为整数。`);
        if (rules.maximum !== undefined && value > rules.maximum) throw new Error(`${label} 不能超过 ${rules.maximum}。`);
        if (rules.minimum !== undefined && value < rules.minimum) {
            throw new Error(`${label} must be at least ${rules.minimum}`);
        }
    }
    if (rules.valueType === 'date') {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
            throw new Error(`${label} 请填写有效的日历日期，格式为 yyyy-mm-dd。`);
        }
        const year = Number(value.slice(0, 4));
        const month = Number(value.slice(5, 7));
        const day = Number(value.slice(8, 10));
        const date = new Date(year, month - 1, day);
        if (year < 1900 || date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
            throw new Error(`${label} 请填写有效的日历日期，格式为 yyyy-mm-dd。`);
        }
        if (rules.notFuture && date.getTime() > Date.now()) throw new Error(`${label} 核验日期不能晚于今天，请另填计划核验日期。`);
        return XlsxPopulate.dateToNumber(date);
    }
    return value;
}
function normalizeFields(rawFields) {
    if (rawFields === undefined || rawFields === null) {
        return {};
    }
    if (!isRecord(rawFields)) {
        throw new Error('fields must be an object');
    }
    const fields = Object.create(null);
    for (const [key, value] of Object.entries(rawFields)){
        const field = key.trim();
        if (!field) {
            throw new Error('fields contains an empty key');
        }
        if (Object.hasOwn(fields, field)) throw new Error(`fields.${field} 重复。`);
        fields[field] = assertCellValue(value, `fields.${field}`);
    }
    return fields;
}
function normalizeRows(rawTables, template) {
    const tables = isRecord(rawTables) ? rawTables : {};
    const rawRows = tables[template.tableKey];
    if (!Array.isArray(rawRows)) {
        throw new Error(`missing required table: ${template.tableKey}`);
    }
    if (rawRows.length > template.maxRows) {
        throw new Error(`table ${template.tableKey} exceeds ${template.maxRows} rows`);
    }
    return rawRows.map((row, rowIndex)=>{
        if (!isRecord(row)) {
            throw new Error(`${template.tableKey}[${rowIndex}] must be an object`);
        }
        const normalized = Object.create(null);
        for (const column of template.columns){
            if (column.required && !Object.hasOwn(row, column.key)) {
                throw new Error(`missing required column ${template.tableKey}[${rowIndex}].${column.key}`);
            }
        }
        for (const [key, value] of Object.entries(row)){
            const column = key.trim();
            if (!column) {
                throw new Error(`${template.tableKey}[${rowIndex}] contains an empty column`);
            }
            if (Object.hasOwn(normalized, column)) throw new Error(`${template.tableKey}[${rowIndex}].${column} 重复。`);
            normalized[column] = assertCellValue(value, `${template.tableKey}[${rowIndex}].${column}`);
        }
        for (const column of template.columns){
            normalized[column.key] = normalizeTemplateValue(normalized[column.key], column, `${template.tableKey}[${rowIndex}].${column.key}`);
        }
        if (template.dateRange) {
            const { startKey, endKey } = template.dateRange;
            if (typeof normalized[startKey] === 'number' && typeof normalized[endKey] === 'number' && normalized[endKey] < normalized[startKey]) {
                throw new Error(`${template.tableKey}[${rowIndex}].${endKey} must not precede ${startKey}`);
            }
        }
        return normalized;
    });
}
function sanitizeFilenamePart(value) {
    return value.replace(/[<>:"/\\|?*]+/gu, '-').replaceAll(NULL_CHARACTER, '-').replace(/\s+/gu, ' ').trim().replace(/^\.+|\.+$/gu, '');
}
function normalizeOutputName(template, title, rawOutputName) {
    const outputName = optionalString(rawOutputName, 'outputName');
    const candidate = outputName ?? `${sanitizeFilenamePart(title) || template.name}${XLSX_EXT}`;
    if (candidate.includes('/') || candidate.includes('\\') || candidate.includes('\0')) {
        throw new Error('outputName must be a filename, not a path');
    }
    const extension = path.extname(candidate).toLowerCase();
    if (!extension) {
        return `${candidate}${XLSX_EXT}`;
    }
    if (extension !== XLSX_EXT) {
        throw new Error(`outputName extension must be ${XLSX_EXT}`);
    }
    return candidate;
}
function normalizeGenerateWorkbookParams(rawParams) {
    if (!isRecord(rawParams)) {
        throw new Error('office.generateWorkbook params required');
    }
    const templateId = assertString(rawParams.templateId, 'templateId');
    const template = getExcelTemplate(templateId);
    if (!template) {
        throw new Error(`unknown Excel template: ${templateId}`);
    }
    const title = optionalString(rawParams.title, 'title') ?? template.name;
    const period = optionalString(rawParams.period, 'period') ?? '';
    const fields = normalizeFields(rawParams.fields);
    const unknown = Object.keys(fields).filter((k)=>!template.fields.some((f)=>f.key === k)).map((k)=>'fields.' + k);
    const tables = rawParams.tables;
    if (!isRecord(tables)) throw new Error('tables 必须为工作表对象。');
    const primary = {
        ...template,
        columns: [
            ...template.columns,
            ...template.sourceInputs ?? []
        ]
    };
    const defs = [
        primary,
        ...template.additionalTables ?? []
    ];
    for (const [table, values] of Object.entries(tables)){
        const def = defs.find((t)=>t.tableKey === table);
        if (!def) {
            unknown.push('tables.' + table);
            continue;
        }
        const keys = new Set(def.columns.map((c)=>c.key));
        if (Array.isArray(values)) values.forEach((row, i)=>{
            if (isRecord(row)) {
                for (const k of Object.keys(row))if (!keys.has(k)) unknown.push(`${table}[${i}].${k}（第 ${i + 1} 条）`);
            }
        });
    }
    if (unknown.length) throw new Error('模板未定义以下内容，请映射字段或明确移除后重试。' + unknown.join('、'));
    const blank = template.tableKey === 'requirementRows' && String(fields.blankTemplate) === 'true';
    for (const field of template.fields){
        fields[field.key] = normalizeTemplateValue(fields[field.key], blank ? {
            ...field,
            required: false
        } : field, `fields.${field.key}`);
    }
    const rows = normalizeRows(tables, primary);
    if (!rows.length && !blank) throw new Error(`表 ${template.tableKey} 没有明细，请检查来源。仅空白需求模板可指定 fields.blankTemplate=true。`);
    if (rows.length && blank) throw new Error('空白模板不能同时含有明细。');
    const extra = {};
    for (const def of template.additionalTables ?? []){
        extra[def.tableKey] = !Object.hasOwn(tables, def.tableKey) && def.minRows === 0 ? [] : normalizeRows(tables, def);
        if (extra[def.tableKey].length < def.minRows) throw new Error(`${def.tableKey} 最少需要 ${def.minRows} 行。`);
    }
    let columns = [
        ...template.columns
    ];
    let outputFields = [
        ...template.fields
    ].filter((f)=>f.key !== 'blankTemplate');
    if (template.tableKey === 'comparisonRows') {
        if (!fields.competitorB) {
            for (const [i, row] of rows.entries()){
                if (row.competitorBStatus || row.evidenceB || template.sourceInputs?.some((c)=>c.key.endsWith('B') && row[c.key] != null)) {
                    throw new Error(`fields.competitorB required for comparisonRows[${i}]`);
                }
            }
            columns = columns.filter((c)=>![
                    'competitorBStatus',
                    'evidenceB'
                ].includes(c.key));
            outputFields = outputFields.filter((f)=>f.key !== 'competitorB');
        }
        checkComparisons(template, fields, rows, extra);
        for (const party of parties.filter((p)=>fields[p.name])){
            const hasPrices = rows.some((row)=>row['value' + party.suffix] != null);
            if (hasPrices) {
                columns = columns.map((c)=>c.key === party.status ? {
                        ...c,
                        label: c.label + '或原值',
                        allowedValues: undefined
                    } : c);
                for (const row of rows)if (!row[party.status]) row[party.status] = row['value' + party.suffix];
            }
        }
    }
    if (template.tableKey === 'releaseRows') {
        checkRelease(rows);
        columns.push(...reviewColumns);
    }
    if (template.tableKey === 'requirementRows') columns.push(reviewColumns[0]);
    if (template.tableKey === 'salesRows') {
        checkSales(rows);
        columns.push(...salesColumns);
    }
    const outputName = normalizeOutputName(template, title, rawParams.outputName);
    return {
        template: {
            ...template,
            fields: outputFields,
            columns
        },
        title,
        period,
        fields,
        rows,
        outputName,
        extra
    };
}
function setCellValue(cell, value) {
    cell.value(value === null ? undefined : value);
}
function styleCell(cell, values) {
    cell.style({
        fill: {
            type: 'pattern',
            pattern: 'none'
        },
        ...values
    });
}
function styleTableCell(cell, column) {
    styleCell(cell, {
        fontFamily: 'Microsoft YaHei',
        fontSize: 11,
        verticalAlignment: 'center',
        wrapText: true
    });
    if (column.numberFormat) {
        cell.style('numberFormat', column.numberFormat);
    }
}
function configureSheet(sheet, columns) {
    sheet.freezePanes(columns[0].key === 'requirementId' ? 'B5' : 'A5');
    sheet.pageMarginsPreset('normal');
    sheet.printOptions('headings', false);
    columns.forEach((column, index)=>{
        sheet.column(index + 1).width(column.width);
    });
}
function writeTitle(sheet, title, columnCount, accentColor) {
    const lastColumn = letters(columnCount);
    sheet.range(`A1:${lastColumn}1`).merged(true);
    const titleCell = sheet.cell('A1');
    titleCell.value(title);
    titleCell.style({
        bold: true,
        fontFamily: 'Microsoft YaHei',
        fontSize: 18,
        fontColor: 'FFFFFF',
        fill: accentColor ?? '1F4E79',
        horizontalAlignment: 'center',
        verticalAlignment: 'center'
    });
    sheet.row(1).height(30);
}
function writeMetaRows(sheet, spec) {
    sheet.cell('A2').value(spec.period ? '期间' : '');
    sheet.cell('B2').value(spec.period);
    styleCell(sheet.cell('A2'), {
        bold: true,
        fontFamily: 'Microsoft YaHei'
    });
    styleCell(sheet.cell('B2'), {
        fontFamily: 'Microsoft YaHei'
    });
    const fieldPairsOnRow = Math.floor(spec.template.columns.length / 2);
    spec.template.fields.filter((f)=>!f.placement).forEach((field, index)=>{
        const overflow = index >= fieldPairsOnRow;
        const row = overflow ? 2 : 3;
        const labelColumn = overflow ? 3 + (index - fieldPairsOnRow) * 2 : 1 + index * 2;
        const valueColumn = labelColumn + 1;
        if (field.key === 'dataNote' && valueColumn < spec.template.columns.length) {
            const end = letters(spec.template.columns.length);
            sheet.range(letters(valueColumn) + row + ':' + end + row).merged(true);
        }
        sheet.cell(row, labelColumn).value(field.label);
        setCellValue(sheet.cell(row, valueColumn), spec.fields[field.key] === null || spec.fields[field.key] === '' ? field.emptyLabel ?? '' : spec.fields[field.key] ?? '');
        styleCell(sheet.cell(row, labelColumn), {
            bold: true,
            fontFamily: 'Microsoft YaHei'
        });
        styleCell(sheet.cell(row, valueColumn), {
            fontFamily: 'Microsoft YaHei',
            wrapText: Boolean(spec.template.rowHeight),
            verticalAlignment: 'center'
        });
        if (field.numberFormat) {
            sheet.cell(row, valueColumn).style('numberFormat', field.numberFormat);
        }
        if (spec.template.rowHeight) {
            const width = field.key === 'dataNote' ? spec.template.columns.slice(valueColumn - 1).reduce((sum, c)=>sum + c.width, 0) : spec.template.columns[valueColumn - 1]?.width ?? 20;
            const height = wrappedTextHeight(spec.fields[field.key], width);
            sheet.row(row).height(Math.max(48, sheet.row(row).height() ?? 0, height));
            sheet.cell(row, labelColumn).style({
                wrapText: true,
                verticalAlignment: 'center'
            });
        }
    });
}
function writeHeaders(sheet, columns, accentColor) {
    columns.forEach((column, index)=>{
        const cell = sheet.cell(HEADER_ROW, index + 1);
        cell.value(column.label);
        cell.style({
            bold: true,
            fontFamily: 'Microsoft YaHei',
            fontColor: 'FFFFFF',
            fill: accentColor ?? '5B9BD5',
            horizontalAlignment: 'center',
            verticalAlignment: 'center',
            wrapText: true
        });
    });
    sheet.row(HEADER_ROW).height(34);
}
function writeRows(sheet, spec) {
    spec.rows.forEach((row, rowIndex)=>{
        const targetRow = DATA_START_ROW + rowIndex;
        const estimatedHeight = Math.max(spec.template.rowHeight ?? 24, ...spec.template.columns.map((column)=>wrappedTextHeight(row[column.key], column.width)));
        sheet.row(targetRow).height(estimatedHeight);
        spec.template.columns.forEach((column, columnIndex)=>{
            const cell = sheet.cell(targetRow, columnIndex + 1);
            setCellValue(cell, (row[column.key] === null || row[column.key] === '') && column.emptyLabel !== undefined ? column.emptyLabel : row[column.key] ?? null);
            styleTableCell(cell, column);
            if (column.allowedValues) {
                const choices = spec.template.tableKey === 'comparisonRows' && /Status$/u.test(column.key) ? column.allowedValues.filter((choice)=>choice !== '已核实') : column.allowedValues;
                cell.dataValidation(listRule(choices, !column.required));
            }
            if (column.valueType === 'number' && (column.integer || column.maximum !== undefined || column.minimum !== undefined)) {
                const addr = letters(columnIndex + 1) + targetRow;
                const rules = [
                    `ISNUMBER(${addr})`
                ];
                if (column.integer) rules.push(`INT(${addr})=${addr}`);
                if (column.minimum !== undefined) rules.push(`${addr}>=${column.minimum}`);
                if (column.maximum !== undefined) rules.push(`${addr}<=${column.maximum}`);
                cell.dataValidation(validation('请按列要求填写有效数值。', {
                    formula1: `OR(${addr}="",AND(${rules.join(',')}))`
                }));
            }
        });
        if (spec.template.tableKey === 'releaseRows') scheduleValidation(sheet, targetRow, 'F', 'G', 'I');
        if (spec.template.tableKey === 'taskRows') scheduleValidation(sheet, targetRow, 'C', 'D');
        if (spec.template.tableKey === 'customerRows') sheet.cell('D' + targetRow).dataValidation(contactDateRule(targetRow));
    });
}
export function contactDateRule(r) {
    return validation('请输入有效的日历日期。', {
        formula1: `OR(D${r}="",AND(ISNUMBER(D${r}),INT(D${r})=D${r},D${r}>=1,D${r}<=2958465,D${r}<>60))`
    });
}
export function writeCount(sheet, total, missing, task) {
    const range = `A5:A${total - 1}`;
    const count = `"全表 "&COUNTA(${range})&" 条"`;
    const note = task ? `&IF(COUNTBLANK(${range})>0,"（另有 "&COUNTBLANK(${range})&" 条缺任务名）","")` : '';
    formula(sheet, 'A' + total, count + note, `全表 ${total - 5 - missing} 条` + (task && missing ? `（另有 ${missing} 条缺任务名）` : ''));
    if (task) sheet.row(total).height(50);
}
function writeSummary(sheet, spec) {
    const { template, rows } = spec;
    const total = 5 + rows.length;
    if (!rows.length) {
        sheet.cell('A2').value('空白模板');
        sheet.row(5).height(54);
        template.columns.forEach((column, i)=>{
            const cell = sheet.cell(5, i + 1);
            styleTableCell(cell, column);
            if (column.allowedValues) cell.dataValidation(listRule(column.allowedValues, !column.required));
        });
        return;
    }
    if (template.tableKey === 'releaseRows' || template.tableKey === 'requirementRows') {
        return writeReview(sheet, rows, template.tableKey === 'releaseRows', template.columns);
    }
    sheet.row(total).height(34);
    template.columns.forEach((column, i)=>{
        const cell = sheet.cell(total, i + 1);
        styleTableCell(cell, column);
        cell.style({
            bold: true,
            fill: 'DFEAF6'
        });
        if (!i) writeCount(sheet, total, rows.filter((r)=>r[column.key] == null).length, template.tableKey === 'taskRows');
        if (column.summary === 'sum') {
            const col = letters(i + 1);
            const range = `${col}5:${col}${total - 1}`;
            const sum = rows.every((r)=>typeof r[column.key] === 'number') ? rows.reduce((t, r)=>t + Number(r[column.key]), 0) : '待补数据';
            formula(sheet, col + total, `IF(COUNT(${range})=ROWS(${range}),SUM(${range}),"待补数据")`, sum);
        }
    });
    if (template.tableKey === 'salesRows') writeSales(sheet, rows);
}
async function renderWorkbook(spec) {
    const workbook = await XlsxPopulate.fromBlankAsync();
    let sheet = workbook.sheet(0);
    if (!sheet) throw new Error('空白工作簿缺少初始工作表。');
    const study = spec.template.id === STUDY_ID;
    const overview = spec.template.fields.some((f)=>f.placement === 'overview' && spec.fields[f.key]);
    if (overview) {
        writeBrief(sheet, spec.title, spec.template.tableKey === 'releaseRows', spec.fields);
        sheet = workbook.addSheet(spec.template.sheetName);
    } else if (study) {
        writeIntro(sheet.name('说明'), spec.title, spec.fields, spec.period);
        sheet = workbook.addSheet('对比矩阵');
    } else sheet.name(spec.template.sheetName);
    configureSheet(sheet, spec.template.columns);
    writeTitle(sheet, spec.title, spec.template.columns.length, spec.template.accentColor);
    writeMetaRows(sheet, spec);
    writeHeaders(sheet, spec.template.columns, spec.template.accentColor);
    writeRows(sheet, spec);
    if (!study && spec.template.tableKey === 'comparisonRows' && spec.rows.some((r)=>priceLine(spec.fields, r))) {
        const col = spec.template.columns.length + 1;
        sheet.column(col).width(40);
        sheet.cell(4, col).value(priceHeader).style({
            fill: '315A83',
            fontColor: 'FFFFFF',
            bold: true,
            wrapText: true
        });
        spec.rows.forEach((row, i)=>{
            sheet.cell(i + 5, col).value(priceLine(spec.fields, row)).style({
                wrapText: true,
                verticalAlignment: 'center',
                fill: i % 2 ? 'F4F8FC' : 'FFFFFF'
            });
        });
    }
    const table = writeSummary(sheet, spec);
    if (!table && spec.rows.length) sheet.range(`A4:${letters(spec.template.columns.length)}${4 + spec.rows.length}`).autoFilter();
    if (study) {
        const chart = studySheets(workbook, spec.extra);
        return finish(workbook, {
            chart,
            headerRows: [
                0,
                4,
                0,
                5,
                4
            ],
            fit: [
                true,
                spec.rows.length <= 22,
                true,
                spec.extra.questionRows.length <= 14,
                spec.extra.summaryRows.length <= 16
            ]
        });
    }
    if (spec.template.sourceInputs?.some((c)=>spec.rows.some((row)=>row[c.key] != null))) writeSources(workbook.addSheet('资料与计价'), spec.fields, spec.rows);
    return finish(workbook, overview ? {
        table,
        overview: true,
        tableSheet: 1,
        headerRows: [
            0,
            4,
            1
        ],
        fit: [
            true
        ]
    } : {
        table
    });
}
export function listExcelTemplates() {
    return structuredClone(EXCEL_TEMPLATES);
}
export async function renderExcelWorkbookFromTemplate(rawParams) {
    const spec = normalizeGenerateWorkbookParams(rawParams);
    const buffer = await renderWorkbook(spec);
    return {
        buffer,
        outputName: spec.outputName,
        templateId: spec.template.id,
        templateName: spec.template.name,
        summary: [
            spec.rows.length === 0 ? '已生成空白模板，未提取需求。' : spec.template.id === STUDY_ID ? 'office_generate_workbook ' + STUDY_ID + ' 已生成说明、对比矩阵、使用方式、待确认清单及结论摘要。' : `excel.generateWorkbook: rendered ${spec.template.id} with ${spec.rows.length} row(s) in ${spec.template.tableKey}`,
            ...spec.template.tableKey === 'salesRows' ? salesWarnings(spec.rows) : [],
            ...spec.template.tableKey === 'releaseRows' ? releaseWarnings(spec.rows) : []
        ]
    };
}
