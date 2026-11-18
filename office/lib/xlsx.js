import XlsxPopulate from 'xlsx-populate';
import { OfficeError } from './runtime.js';
const CELL_ADDRESS_RE = /^[A-Z]{1,3}[1-9][0-9]*$/iu;
function assertString(value, label) {
    if (typeof value !== 'string' || !value.trim()) {
        throw new Error(`${label} required`);
    }
    return value.trim();
}
function assertCellValue(value, label) {
    if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        return value;
    }
    throw new Error(`${label} must be a string, number, boolean, or null`);
}
function assertPositiveInteger(value, label, fallback) {
    if (value === undefined || value === null) {
        return fallback;
    }
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
        throw new Error(`${label} must be a positive integer`);
    }
    return value;
}
function normalizeSetCellsOperation(raw) {
    const sheet = assertString(raw.sheet, 'sheet');
    if (Array.isArray(raw.cells)) {
        const cells = raw.cells.map((entry, index)=>{
            if (!entry || typeof entry !== 'object') {
                throw new Error(`cells[${index}] must be an object`);
            }
            const cell = assertString(entry.cell, `cells[${index}].cell`);
            if (!CELL_ADDRESS_RE.test(cell)) {
                throw new Error(`invalid cell address: ${cell}`);
            }
            return {
                cell: cell.toUpperCase(),
                value: assertCellValue(entry.value, `cells[${index}].value`)
            };
        });
        if (cells.length === 0) {
            throw new Error('cells must not be empty');
        }
        return {
            type: 'xlsx.setCells',
            sheet,
            cells
        };
    }
    if (!raw.cells || typeof raw.cells !== 'object') {
        throw new Error('cells must be an array or object');
    }
    const cells = {};
    for (const [cell, value] of Object.entries(raw.cells)){
        if (!CELL_ADDRESS_RE.test(cell)) {
            throw new Error(`invalid cell address: ${cell}`);
        }
        cells[cell.toUpperCase()] = assertCellValue(value, `cells.${cell}`);
    }
    if (Object.keys(cells).length === 0) {
        throw new Error('cells must not be empty');
    }
    return {
        type: 'xlsx.setCells',
        sheet,
        cells
    };
}
function normalizeFillRowsOperation(raw) {
    const sheet = assertString(raw.sheet, 'sheet');
    if (!Array.isArray(raw.rows) || raw.rows.length === 0) {
        throw new Error('rows must be a non-empty array');
    }
    const rows = raw.rows.map((row, rowIndex)=>{
        if (!row || typeof row !== 'object' || Array.isArray(row)) {
            throw new Error(`rows[${rowIndex}] must be an object`);
        }
        const normalized = {};
        for (const [key, value] of Object.entries(row)){
            const header = key.trim();
            if (!header) {
                throw new Error(`rows[${rowIndex}] contains an empty header`);
            }
            normalized[header] = assertCellValue(value, `rows[${rowIndex}].${header}`);
        }
        return normalized;
    });
    const headerRow = assertPositiveInteger(raw.headerRow, 'headerRow', 1);
    const startRow = assertPositiveInteger(raw.startRow, 'startRow', headerRow + 1);
    const templateRow = raw.templateRow === undefined ? undefined : assertPositiveInteger(raw.templateRow, 'templateRow', startRow);
    return {
        type: 'xlsx.fillRows',
        sheet,
        headerRow,
        startRow,
        ...templateRow === undefined ? {} : {
            templateRow
        },
        rows
    };
}
function getSheet(workbook, name) {
    const sheet = workbook.sheet(name);
    if (!sheet) {
        throw new OfficeError('XLSX_SHEET_NOT_FOUND', `找不到工作表 ${JSON.stringify(name.slice(0, 31))}。请核对工作簿中的工作表名称后重试。`);
    }
    return sheet;
}
function normalizeXlsxOperation(operation) {
    if (operation.type === 'xlsx.setCells') {
        return normalizeSetCellsOperation(operation);
    }
    if (operation.type === 'xlsx.fillRows') {
        return normalizeFillRowsOperation(operation);
    }
    throw new Error(`unsupported xlsx operation: ${operation.type}`);
}
function setCellValue(cell, value) {
    cell.value(value === null ? undefined : value);
}
function applySetCells(sheet, operation) {
    const entries = Array.isArray(operation.cells) ? operation.cells : Object.entries(operation.cells).map(([cell, value])=>({
            cell,
            value
        }));
    for (const entry of entries){
        setCellValue(sheet.cell(entry.cell), entry.value);
    }
    return `xlsx.setCells: wrote ${entries.length} cell(s) on ${operation.sheet}`;
}
function columnNameToNumber(name) {
    const upperName = name.toUpperCase();
    let value = 0;
    for(let index = 0; index < upperName.length; index += 1){
        value = value * 26 + (upperName.charCodeAt(index) - 64);
    }
    return value;
}
function resolveUsedEndColumn(sheet, fallback) {
    const address = sheet.usedRange()?.address();
    if (!address) {
        return fallback;
    }
    const endAddress = address.split(':').at(-1) ?? address;
    const match = /^([A-Z]+)/iu.exec(endAddress);
    return match?.[1] ? Math.max(fallback, columnNameToNumber(match[1])) : fallback;
}
function readHeaderMap(sheet, headerRow, minColumns) {
    const headers = new Map();
    const endColumn = resolveUsedEndColumn(sheet, minColumns);
    for(let column = 1; column <= endColumn; column += 1){
        const raw = sheet.cell(headerRow, column).value();
        const header = typeof raw === 'string' ? raw.trim() : raw === undefined ? '' : String(raw);
        if (header && !headers.has(header)) {
            headers.set(header, column);
        }
    }
    return headers;
}
function copyTemplateCellStyle(params) {
    if (params.templateRow === params.targetRow) {
        return;
    }
    const source = params.sheet.cell(params.templateRow, params.column);
    const target = params.sheet.cell(params.targetRow, params.column);
    const sourceRef = source;
    const targetRef = target;
    const styleId = sourceRef._style?.id() ?? sourceRef._styleId;
    delete targetRef._style;
    if (styleId === undefined) delete targetRef._styleId;
    else targetRef._styleId = styleId;
}
function copyTemplateRowBasics(sheet, templateRow, targetRow) {
    if (templateRow === targetRow) {
        return;
    }
    const sourceRow = sheet.row(templateRow);
    const targetRowRef = sheet.row(targetRow);
    const height = sourceRow.height();
    if (height !== undefined) {
        targetRowRef.height(height);
    }
    targetRowRef.hidden(sourceRow.hidden());
}
function applyFillRows(sheet, operation) {
    const uniqueHeaders = Array.from(new Set(operation.rows.flatMap((row)=>Object.keys(row).map((key)=>key.trim()))));
    const headerMap = readHeaderMap(sheet, operation.headerRow ?? 1, uniqueHeaders.length);
    for (const header of uniqueHeaders){
        if (!headerMap.has(header)) {
            throw new Error(`header not found on ${operation.sheet}: ${header}`);
        }
    }
    const startRow = operation.startRow ?? (operation.headerRow ?? 1) + 1;
    operation.rows.forEach((row, rowIndex)=>{
        const targetRow = startRow + rowIndex;
        if (operation.templateRow !== undefined) {
            copyTemplateRowBasics(sheet, operation.templateRow, targetRow);
        }
        for (const [header, value] of Object.entries(row)){
            const column = headerMap.get(header);
            if (!column) {
                throw new Error(`header not found on ${operation.sheet}: ${header}`);
            }
            if (operation.templateRow !== undefined) {
                copyTemplateCellStyle({
                    sheet,
                    templateRow: operation.templateRow,
                    targetRow,
                    column
                });
            }
            setCellValue(sheet.cell(targetRow, column), value);
        }
    });
    return `xlsx.fillRows: filled ${operation.rows.length} row(s) on ${operation.sheet}`;
}
export async function applyXlsxOperations(input, operations) {
    const workbook = await XlsxPopulate.fromDataAsync(input);
    const summary = [];
    for (const rawOperation of operations){
        const operation = normalizeXlsxOperation(rawOperation);
        const sheet = getSheet(workbook, operation.sheet);
        if (operation.type === 'xlsx.setCells') {
            summary.push(applySetCells(sheet, operation));
        } else {
            summary.push(applyFillRows(sheet, operation));
        }
    }
    return {
        buffer: Buffer.from(await workbook.outputAsync()),
        summary
    };
}
