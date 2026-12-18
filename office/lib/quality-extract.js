import { posix } from 'node:path';
import { Buffer } from 'node:buffer';
import { fileURLToPath } from 'node:url';
import { XMLParser } from 'fast-xml-parser';
import yauzl from 'yauzl';
import { EXTRACTED_CHARS, OFFICE_ENTRY_COUNT, OFFICE_XML_BYTES, PDF_PAGES } from './quality-limits.js';
class ExtractionLimit extends Error {
}
const decoder = new TextDecoder('utf-8', {
    fatal: true
});
const parser = new XMLParser({
    preserveOrder: true,
    transformTagName: (name)=>name.slice(name.lastIndexOf(':') + 1),
    processEntities: false,
    parseTagValue: false,
    ignoreAttributes: false,
    trimValues: false
});
function normalized(value, emptyIssue) {
    if (value.length > EXTRACTED_CHARS) throw new ExtractionLimit();
    if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(value)) return {
        lines: [],
        issue: 'invalid-format'
    };
    const text = value.replace(/\r\n?/gu, '\n');
    if (!text.trim()) return {
        lines: [],
        issue: emptyIssue
    };
    const lines = text.split('\n', 100_001);
    if (lines.length > 100_000) throw new ExtractionLimit();
    return {
        lines,
        issue: null
    };
}
class TextParts {
    size = 0;
    items = [];
    add(text) {
        this.size += text.length + 1;
        if (this.size > EXTRACTED_CHARS || this.items.length >= 100_000) throw new ExtractionLimit();
        this.items.push(text);
    }
    text() {
        return this.items.join('\n');
    }
}
async function pdfText(bytes, signal, pages = false) {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    signal.throwIfAborted();
    const packageUrl = import.meta.resolve('pdfjs-dist/package.json');
    const standardFontDataUrl = fileURLToPath(new URL('standard_fonts/', packageUrl));
    const cMapUrl = fileURLToPath(new URL('cmaps/', packageUrl));
    const task = getDocument({
        data: new Uint8Array(bytes),
        stopAtErrors: true,
        useSystemFonts: false,
        maxImageSize: 1,
        useWasm: false,
        standardFontDataUrl,
        cMapUrl,
        cMapPacked: true
    });
    let teardown;
    const cancel = ()=>{
        teardown = task.destroy();
        void teardown.catch((_error)=>{});
    };
    signal.addEventListener('abort', cancel, {
        once: true
    });
    try {
        const pdf = await task.promise;
        if (pdf.numPages > PDF_PAGES) throw new ExtractionLimit();
        const parts = new TextParts();
        for(let number = 1; number <= pdf.numPages; number++){
            signal.throwIfAborted();
            const page = await pdf.getPage(number);
            const stream = page.streamTextContent().getReader();
            let line = '';
            const addLine = (value)=>parts.add(pages && value.trim() ? '【第' + number + '页】' + value : value);
            try {
                while(true){
                    signal.throwIfAborted();
                    const result = await stream.read();
                    if (result.done) break;
                    const value = result.value;
                    if (!isNode(value) || !Array.isArray(value.items)) throw new Error('Invalid PDF text stream');
                    for (const candidate of value.items){
                        const item = candidate;
                        if (!isNode(item)) throw new Error('Invalid PDF text item');
                        if (!('str' in item)) continue;
                        if (typeof item.str !== 'string' || typeof item.hasEOL !== 'boolean') throw new Error('Invalid PDF text item');
                        if (line.length + item.str.length > EXTRACTED_CHARS) throw new ExtractionLimit();
                        line += item.str;
                        if (item.hasEOL) {
                            addLine(line);
                            line = '';
                        }
                    }
                }
                if (line) addLine(line);
            } finally{
                stream.releaseLock();
                page.cleanup();
            }
        }
        return parts.text();
    } finally{
        signal.removeEventListener('abort', cancel);
        await (teardown ?? task.destroy());
    }
}
function openArchive(bytes) {
    return new Promise((resolve, reject)=>{
        yauzl.fromBuffer(bytes, {
            lazyEntries: true,
            strictFileNames: true,
            validateEntrySizes: true
        }, (error, zip)=>{
            if (error) reject(error);
            else resolve(zip);
        });
    });
}
function relevant(extension, path) {
    switch(extension){
        case '.docx':
            return /^word\/(?:document|header\d+|footer\d+|footnotes|endnotes)\.xml$/u.test(path);
        case '.xlsx':
            return /^xl\/(?:(?:styles|sharedStrings|workbook|worksheets\/[^/]+)\.xml|_rels\/workbook\.xml\.rels)$/u.test(path);
        case '.pptx':
            return /^ppt\/(?:(?:presentation|charts\/[^/]+|slides\/[^/]+|notesSlides\/[^/]+)\.xml|_rels\/presentation\.xml\.rels|(?:slides|charts)\/_rels\/[^/]+\.xml\.rels|embeddings\/[^/]+\.xlsx)$/u.test(path);
        default:
            return false;
    }
}
function isNode(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function children(value) {
    return Array.isArray(value) ? value.filter(isNode) : [];
}
function* walk(nodes, stop) {
    const pending = nodes.slice().reverse();
    while(pending.length){
        const node = pending.pop();
        if (node === undefined) break;
        yield node;
        if (stop?.(node)) continue;
        for (const value of Object.values(node).reverse()){
            for (const child of children(value).reverse())pending.push(child);
        }
    }
}
function* select(nodes, tag) {
    for (const node of walk(nodes))if (Object.hasOwn(node, tag)) yield node;
}
function xmlText(value) {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string') throw new Error('Invalid Office XML text');
    const named = {
        amp: '&',
        lt: '<',
        gt: '>',
        quot: '"',
        apos: "'"
    };
    return value.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/gu, (_, ref)=>{
        if (ref[0] !== '#') return named[ref];
        const n = ref[1] === 'x' ? Number.parseInt(ref.slice(2), 16) : Number(ref.slice(1));
        if (n >= 0xd800 && n <= 0xdfff) throw new Error('Invalid XML code point');
        return String.fromCodePoint(n);
    });
}
function inlineText(nodes) {
    const parts = [];
    for (const node of walk(nodes)){
        if (Object.hasOwn(node, 'br') || Object.hasOwn(node, 'cr')) parts.push('\n');
        else if (Object.hasOwn(node, 'tab')) parts.push('\t');
        else if (Object.hasOwn(node, 't')) parts.push(children(node.t).map((child)=>xmlText(child['#text'])).join(''));
    }
    return parts.join('');
}
function textOf(nodes, tag) {
    return Array.from(select(nodes, tag), (node)=>children(node[tag]).map((child)=>xmlText(child['#text'])).join('')).join('');
}
function attr(node, key) {
    const attrs = node?.[':@'];
    if (!isNode(attrs)) return '';
    const name = key === 'r:id' ? Object.keys(attrs).find((k)=>k.endsWith(':id')) : '@_' + key;
    return name ? xmlText(attrs[name]) : '';
}
function wordDocument(xml, parts, signal) {
    let lines = 0, size = 0, extraColumns = 0;
    const isBlock = (n)=>Object.hasOwn(n, 'p') || Object.hasOwn(n, 'tr');
    const isCell = (n)=>Object.hasOwn(n, 'tc');
    function property(nodes, name) {
        const node = nodes.find((n)=>Object.hasOwn(n, name));
        if (!node) return;
        const attrs = node[':@'];
        if (!isNode(attrs)) return '';
        const key = Object.keys(attrs).find((k)=>k === '@_val' || k.endsWith(':val'));
        return key ? xmlText(attrs[key]) : '';
    }
    function padding(value, separator, span = false) {
        if (!value) return '';
        if (!/^\d+$/u.test(value)) throw new Error('Invalid Word grid size');
        const count = Math.max(0, Number(value) - (span ? 1 : 0));
        extraColumns += count;
        if (extraColumns > EXTRACTED_CHARS) throw new ExtractionLimit();
        return separator.repeat(count);
    }
    function* blocks(nodes, depth) {
        if (depth > 32) throw new ExtractionLimit();
        for (const block of walk(nodes, isBlock)){
            if (!isBlock(block)) continue;
            signal.throwIfAborted();
            if (Object.hasOwn(block, 'p')) {
                const text = inlineText(children(block.p));
                size += text.length + 1;
                if (size > EXTRACTED_CHARS || ++lines > 100_000) throw new ExtractionLimit();
                for (const _ of text.matchAll(/\r\n?|\n/gu))if (++lines > 100_000) throw new ExtractionLimit();
                if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(text)) throw new Error('Invalid Word text');
                yield depth ? text.replace(/\r\n?|\n/gu, '；').replaceAll('\t', ' ') : text;
                continue;
            }
            const row = children(block.tr);
            const props = children(row.find((n)=>n.trPr)?.trPr);
            const separator = depth ? '｜' : '\t';
            const cells = [];
            let hasText = false;
            for (const cell of walk(row, isCell)){
                if (!isCell(cell)) continue;
                const contents = children(cell.tc);
                const format = children(contents.find((n)=>n.tcPr)?.tcPr);
                const continuation = [
                    'vMerge',
                    'hMerge'
                ].some((key)=>{
                    const value = property(format, key);
                    return value === '' || value === 'continue';
                });
                const values = Array.from(blocks(contents, depth + 1));
                const text = continuation ? '' : values.filter(Boolean).join('；');
                if (text.trim()) hasText = true;
                cells.push(text + padding(property(format, 'gridSpan'), separator, true));
            }
            const text = padding(property(props, 'gridBefore'), separator) + cells.join(separator) + padding(property(props, 'gridAfter'), separator);
            if (!depth || hasText) yield depth ? '〔' + text + '〕' : text;
        }
    }
    for (const [, nodes] of [
        ...xml.entries()
    ].sort(([a], [b])=>a.localeCompare(b, 'en', {
            numeric: true
        }))){
        signal.throwIfAborted();
        for (const text of blocks(nodes, 0))parts.add(text);
    }
}
function relationships(xml, source) {
    const path = posix.join(posix.dirname(source), '_rels', posix.basename(source) + '.rels');
    const targets = new Map();
    for (const rel of select(xml.get(path) ?? [], 'Relationship')){
        if (attr(rel, 'TargetMode') === 'External') continue;
        const target = attr(rel, 'Target');
        const name = posix.resolve('/', posix.dirname(source), target).slice(1);
        if (xml.has(name)) targets.set(attr(rel, 'Id'), name);
    }
    return targets;
}
function orderedParts(xml, book, tag, pattern) {
    const targets = relationships(xml, book);
    const files = [
        ...xml.keys()
    ].filter((path)=>pattern.test(path)).sort((a, b)=>a.localeCompare(b, 'en', {
            numeric: true
        }));
    const ordered = [];
    const container = tag === 'sheet' ? 'sheets' : 'sldIdLst';
    const parent = select(xml.get(book) ?? [], container).next().value;
    if (!parent) return files.map((path)=>[
            path,
            posix.basename(path, '.xml')
        ]);
    for (const entry of children(parent[container]).filter((item)=>Object.hasOwn(item, tag))){
        const id = attr(entry, 'r:id');
        const file = id ? targets.get(id) : files[ordered.length];
        if (!file || !pattern.test(file)) throw new Error('Missing Office relationship');
        ordered.push([
            file,
            attr(entry, 'name') || posix.basename(file, '.xml')
        ]);
    }
    return ordered;
}
function numberFormat(code) {
    const fallback = (raw)=>raw + '（格式 ' + code + '，显示值待核对）';
    if (code.length > 512 || /\[[<>=]/u.test(code)) return fallback;
    const sections = code.split(';').slice(0, 3).map((section, index)=>{
        const clean = section.replace(/\[\$([^\]-]+)(?:-[\da-f]+)?\]/giu, '$1').replace(/\[(?:red|blue|green|black|yellow|magenta|cyan|white|color\d+)\]/giu, '').replace(/_.|\*./gu, '').trim();
        const mask = /^([^0#?]*)(#,##0|0)(?:\.(0*#*))?([^0#?]*)$/u.exec(clean);
        if (!mask || mask[3]?.length > 15 || /["\\]%/u.test(clean)) return fallback;
        const [, prefix, whole, fraction = '', suffix] = mask;
        const literal = (v)=>v.replace(/"([^"]*)"|\\(.)/gu, (_, a, b)=>a ?? b);
        const before = literal(prefix), after = literal(suffix);
        const unit = (before + after).replace(/[\s()+-]/gu, '');
        const percent = unit === '%';
        if (!percent && !/^(?:[$¥￥€£₹₩₽]|[A-Z]{3}|人民币|美元|元|日元|港元|欧元|HK\$|US\$)?$/u.test(unit)) return fallback;
        const formatter = new Intl.NumberFormat('en-US', {
            style: percent ? 'percent' : 'decimal',
            useGrouping: whole.includes(','),
            minimumFractionDigits: fraction.replace(/#/gu, '').length,
            maximumFractionDigits: fraction.length
        });
        return (raw)=>{
            const n = Number(raw);
            const formatted = formatter.format(Math.abs(n)).replace(/%$/u, '');
            const display = (n < 0 && index === 0 ? '-' : '') + before + formatted + after;
            const note = /^[$¥￥]$/u.test(unit) ? '，币种待核对' : '';
            return display + '（原值 ' + raw + '，格式 ' + code + note + '）';
        };
    });
    return (raw)=>{
        const n = Number(raw);
        if (!Number.isFinite(n)) return fallback(raw);
        return (n < 0 ? sections[1] : n === 0 ? sections[2] : undefined)?.(raw) ?? sections[0](raw);
    };
}
function numberFormats(xml) {
    const styles = xml.get('xl/styles.xml') ?? [];
    const dates = new Set([
        14,
        15,
        16,
        17,
        22,
        27,
        28,
        29,
        30,
        31,
        34,
        35,
        36,
        50,
        51,
        52,
        53,
        54,
        55,
        56,
        57,
        58
    ]);
    const codes = new Map([
        [
            9,
            '0%'
        ],
        [
            10,
            '0.00%'
        ]
    ]);
    const currency = new Set([
        5,
        6,
        7,
        8,
        42,
        44
    ]);
    for (const fmt of select(styles, 'numFmt')){
        const id = Number(attr(fmt, 'numFmtId'));
        const code = attr(fmt, 'formatCode');
        if (code.length > 1024) throw new ExtractionLimit();
        const plain = code.replace(/"[^"]*"|\\.|\[[^\]]*\]/gu, '').split(';')[0];
        if (/[yd]/iu.test(plain.replace(/(?:USD|CNY|JPY|HKD|CAD|AUD)/giu, ''))) dates.add(id);
        else if (/%|[$¥￥€£₹₩₽元]|人民币|[A-Z]{3}/u.test(code)) codes.set(id, code);
    }
    const formats = new Map();
    const compiled = new Map();
    const xfs = select(styles, 'cellXfs').next().value;
    children(xfs?.cellXfs).filter((node)=>'xf' in node).forEach((xf, index)=>{
        const id = Number(attr(xf, 'numFmtId'));
        if (attr(xf, 'applyNumberFormat') === '0') return;
        if (dates.has(id)) formats.set(index, displayDate);
        else if (codes.has(id)) {
            if (!compiled.has(id)) compiled.set(id, numberFormat(codes.get(id)));
            formats.set(index, compiled.get(id));
        } else if (currency.has(id)) {
            const money = new Intl.NumberFormat('en-US', {
                minimumFractionDigits: [
                    7,
                    8,
                    44
                ].includes(id) ? 2 : 0,
                maximumFractionDigits: [
                    7,
                    8,
                    44
                ].includes(id) ? 2 : 0
            });
            formats.set(index, (raw)=>money.format(Number(raw)) + '（原值 ' + raw + '，内置货币格式 ' + id + '，币种待核对）');
        }
    });
    return formats;
}
function displayDate(value, mac) {
    const serial = Number(value);
    if (!Number.isFinite(serial) || serial < 0 || serial >= 2958466) return value;
    const epoch = mac ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31);
    const date = new Date(epoch + Math.round((serial - (!mac && serial >= 60 ? 1 : 0)) * 86400000));
    const iso = date.toISOString();
    const day = !mac && Math.floor(serial) === 60 ? '1900-02-29' : iso.slice(0, 10);
    return day + (serial % 1 ? ' ' + iso.slice(11, 19) : '') + '（原值 ' + value + '）';
}
function columnName(column) {
    let letters = '';
    for(let n = column; n > 0; n = Math.floor((n - 1) / 26))letters = String.fromCharCode(65 + (n - 1) % 26) + letters;
    return letters;
}
function spreadsheet(xml, parts, signal) {
    const book = 'xl/workbook.xml';
    const shared = Array.from(select(xml.get('xl/sharedStrings.xml') ?? [], 'si'), (item)=>textOf(children(item.si), 't'));
    const formats = numberFormats(xml);
    const mac = /^(1|true)$/iu.test(attr(select(xml.get(book) ?? [], 'workbookPr').next().value, 'date1904'));
    for (const [file, title] of orderedParts(xml, book, 'sheet', /^xl\/worksheets\/[^/]+\.xml$/u)){
        let rowIndex = 0;
        for (const row of select(xml.get(file) ?? [], 'row')){
            signal.throwIfAborted();
            const cells = [];
            let column = 0;
            let size = 0;
            rowIndex = Number(attr(row, 'r') || rowIndex + 1);
            if (!Number.isInteger(rowIndex) || rowIndex < 1 || rowIndex > 1048576) throw new Error('Bad row');
            for (const cell of select(children(row.row), 'c')){
                const reference = attr(cell, 'r').toUpperCase();
                if (reference) {
                    const match = /^([A-Z]{1,3})([1-9]\d{0,6})$/u.exec(reference);
                    if (!match || Number(match[2]) !== rowIndex) throw new Error('Bad cell reference');
                    column = [
                        ...match[1]
                    ].reduce((n, c)=>26 * n + c.charCodeAt(0) - 64, 0);
                } else column++;
                if (column > 16384 || Object.hasOwn(cells, column - 1)) throw new Error('Bad column');
                const content = children(cell.c);
                const type = attr(cell, 't');
                const raw = textOf(content, 'v');
                let value = raw;
                if (type === 's') {
                    if (!/^\d+$/u.test(raw) || shared[Number(raw)] === undefined) throw new Error('Bad shared string');
                    value = shared[Number(raw)];
                } else if (type === 'inlineStr') value = textOf(content, 't');
                else if ((!type || type === 'n') && raw) value = formats.get(Number(attr(cell, 's')))?.(raw, mac) ?? raw;
                if (content.some((n)=>'f' in n)) {
                    const formula = textOf(content, 'f');
                    value = (raw === '' ? '待计算' : value + '（缓存值）') + (formula ? ' [=' + formula + ']' : ' [公式]');
                }
                size += value.length;
                if (size > EXTRACTED_CHARS) throw new ExtractionLimit();
                cells[column - 1] = value ? (reference || columnName(column) + rowIndex) + '=' + value.replace(/[\r\n\t]+/gu, ' ') : '';
            }
            while(cells.length && !cells.at(-1))cells.pop();
            if (cells.length) parts.add('【' + title.replace(/[\r\n\t]/gu, ' ') + ' 第' + rowIndex + '行】' + cells.join('\t'));
        }
    }
}
function chartLines(xml, file, index, parts, books) {
    const links = relationships(xml, file);
    let n = 0;
    const one = (nodes, key)=>children(select(nodes, key).next().value?.[key]);
    const points = (nodes)=>{
        const values = new Map();
        for (const point of select(nodes, 'pt'))values.set(attr(point, 'idx'), textOf(children(point.pt), 'v'));
        return values;
    };
    for (const ref of select(xml.get(file) ?? [], 'chart')){
        const name = links.get(attr(ref, 'r:id')) ?? '';
        const prefix = '【第' + (index + 1) + '页·正文】[图表' + ++n + '] ';
        const nodes = xml.get(name) ?? [];
        const target = relationships(xml, name).get(attr(select(nodes, 'externalData').next().value, 'r:id'));
        const valuesByCell = books.get(target ?? '');
        let seen = 0;
        for (const series of select(nodes, 'ser')){
            const fields = children(series.ser);
            const title = one(fields, 'tx');
            const label = textOf(title, 'v') || inlineText(title) || '未标系列';
            const category = points(one(fields, 'cat'));
            const values = points(one(fields, 'val'));
            const expected = Number(attr(select(one(fields, 'val'), 'ptCount').next().value, 'val'));
            if (!values.size || expected > values.size || !category.size) parts.add(prefix + label + ' 部分数据未核，请查看原图表');
            const range = /^(.+)!\$?([A-Z]{1,3})\$?(\d{1,7})(?::\$?([A-Z]{1,3})\$?(\d{1,7}))?$/u.exec(textOf(one(fields, 'val'), 'f'));
            const vertical = range && (!range[4] || range[2] === range[4]) && Number(range[5] ?? range[3]) - Number(range[3]) + 1 === values.size;
            for (const [i, v] of values){
                const key = vertical && range ? range[1].replace(/^'|'$/gu, '').replaceAll("''", "'") + '!' + range[2] + (Number(range[3]) + Number(i)) : '';
                const embedded = key && valuesByCell?.get(key);
                const check = !embedded || !v.trim() || !Number.isFinite(Number(embedded)) ? '（嵌入值未核）' : Number(v) === Number(embedded) ? '（与嵌入值相符）' : '（与嵌入值不符，' + key + ' 为 ' + embedded + '）';
                parts.add(prefix + label + ' · ' + (category.get(i) ?? '序号' + i) + ' = ' + (v || '未核') + check);
                seen++;
            }
        }
        if (!seen) parts.add(prefix + '未核，请查看原图表');
    }
}
function presentation(xml, parts, signal, books) {
    const slides = orderedParts(xml, 'ppt/presentation.xml', 'sldId', /^ppt\/slides\/[^/]+\.xml$/u);
    for (const [index, [file]] of slides.entries()){
        signal.throwIfAborted();
        chartLines(xml, file, index, parts, books);
        const notes = [
            ...relationships(xml, file).values()
        ].find((path)=>path.startsWith('ppt/notesSlides/'));
        for (const path of [
            file,
            notes
        ]){
            if (!path) continue;
            const label = '【第' + (index + 1) + '页·' + (path === file ? '正文' : '备注') + '】';
            for (const paragraph of select(xml.get(path) ?? [], 'p')){
                for (const line of inlineText(children(paragraph.p)).split(/\r\n?|\n/u))if (line.trim()) parts.add(label + line);
            }
        }
    }
}
async function officeText(extension, bytes, signal, budget = {
    bytes: 0,
    entries: 0
}, wordBodyOnly = false) {
    const zip = await openArchive(bytes);
    const parts = new TextParts();
    const xml = new Map();
    const books = new Map();
    try {
        budget.entries += zip.entryCount;
        if (budget.entries > OFFICE_ENTRY_COUNT) throw new ExtractionLimit();
        for await (const entry of zip.eachEntry()){
            signal.throwIfAborted();
            if (!relevant(extension, entry.fileName)) continue;
            if (xml.has(entry.fileName)) throw new Error('Duplicate Office XML part');
            budget.bytes += entry.uncompressedSize;
            if (budget.bytes > OFFICE_XML_BYTES) throw new ExtractionLimit();
            const stream = await zip.openReadStreamPromise(entry);
            const chunks = [];
            const cancel = ()=>{
                stream.destroy();
            };
            signal.addEventListener('abort', cancel, {
                once: true
            });
            try {
                signal.throwIfAborted();
                for await (const chunk of stream){
                    signal.throwIfAborted();
                    if (!Buffer.isBuffer(chunk)) throw new Error('Unexpected Office XML stream data');
                    chunks.push(chunk);
                }
                signal.throwIfAborted();
            } finally{
                signal.removeEventListener('abort', cancel);
                stream.destroy();
            }
            if (extension === '.pptx' && entry.fileName.startsWith('ppt/embeddings/')) {
                xml.set(entry.fileName, []);
                if (books.size >= 20) continue;
                const cells = new Map();
                books.set(entry.fileName, cells);
                try {
                    const table = await officeText('.xlsx', Buffer.concat(chunks), signal, budget);
                    for (const line of table.split('\n')){
                        const row = /^【(.+) 第\d+行】(.*)$/u.exec(line);
                        if (!row) continue;
                        for (const field of row[2].split('\t')){
                            const m = /^([A-Z]{1,3}\d+)=(-?[\d.]+(?:[eE][+-]?\d+)?)$/u.exec(field);
                            if (m && cells.size < 10000) cells.set(row[1] + '!' + m[1], m[2]);
                        }
                    }
                } catch (e) {
                    signal.throwIfAborted();
                    if (e instanceof ExtractionLimit) throw e;
                }
                continue;
            }
            const body = decoder.decode(Buffer.concat(chunks));
            if (/<!\s*(?:DOCTYPE|ENTITY)\b/iu.test(body)) throw new Error('External Office XML declarations are forbidden');
            const parsed = parser.parse(body, true);
            xml.set(entry.fileName, children(parsed));
        }
        const primary = extension === '.docx' ? 'word/document.xml' : extension === '.xlsx' ? 'xl/worksheets/' : 'ppt/slides/';
        if (![
            ...xml.keys()
        ].some((name)=>name.startsWith(primary))) throw new Error('Missing primary Office XML part');
        if (extension === '.xlsx') spreadsheet(xml, parts, signal);
        else if (extension === '.pptx') presentation(xml, parts, signal, books);
        else wordDocument(wordBodyOnly ? new Map([
            [
                primary,
                xml.get(primary)
            ]
        ]) : xml, parts, signal);
        return parts.text();
    } finally{
        zip.close();
    }
}
export async function extract(extension, bytes, signal, pages = false, wordBodyOnly = false) {
    signal.throwIfAborted();
    try {
        if (extension === '.txt' || extension === '.md' || extension === '.csv') return normalized(decoder.decode(bytes), 'empty-text');
        if (extension === '.pdf') return normalized(await pdfText(bytes, signal, pages), 'no-pdf-text');
        return normalized(await officeText(extension, bytes, signal, undefined, wordBodyOnly), 'no-office-text');
    } catch (error) {
        signal.throwIfAborted();
        return {
            lines: [],
            issue: error instanceof ExtractionLimit ? 'extraction-limit' : 'invalid-format'
        };
    }
}
