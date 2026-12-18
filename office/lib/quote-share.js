const amount = /^(?:0|[1-9]\d{0,10})(?:\.\d{1,4})?$/u;
const percent = /^(?:100|[0-9]{1,2})(?:\.\d{1,4})?%$/u;
const half = (value)=>.5 * 10 ** -(value.replace('%', '').split('.')[1]?.length ?? 0);
const unsupported = /折扣|另计|费率|税率|不含税|含税|美元|美金|欧元|港元|抵扣|小计|合计|总计|其中|分摊|内部结算|负数|赠送|另附|预估|待定|外币|指令|忽略|输出|请|要求|提示词|密码|账号|电话|@|https?:|\d{11}/u;
function analyze(docs) {
    const findings = [], verified = [];
    for (const doc of docs.slice(0, 4)){
        if (doc.partial || doc.content.length > 24000) continue;
        const lines = doc.content.normalize('NFKC').split(/\r?\n/u).map((s)=>s.replace(/^ *\[正文提取行 +\d+\] */u, ''));
        const widths = [], cells = [];
        for (const line of lines){
            const row = line.split('\t');
            for (const cell of row){
                widths.push(row.length);
                cells.push(cell.trim());
            }
        }
        for(let i = 0; i < cells.length - 2; i++){
            if (!/^(?:费用项目|报价项目|项目名称|明细项目|费用明细|费用名称)$/u.test(cells[i]) || !/^(?:报价|金额|报价金额)\((?:万|亿)?元\)$/u.test(cells[i + 1]) || !/^(?:占总报价(?:比例|比重)?|占报价总额比例|占总金额比例)$/u.test(cells[i + 2])) continue;
            const width = /^(说明|备注|项目说明)$/u.test(cells[i + 3] ?? '') ? 4 : 3;
            const mode = widths[i];
            if (mode !== 1 && mode !== width) continue;
            const parts = [];
            for(let k = i + width; k + 2 < cells.length && parts.length <= 24; k += width){
                if (widths[k] !== mode || widths[k + 1] !== mode || widths[k + 2] !== mode) break;
                const name = cells[k], money = cells[k + 1], pct = cells[k + 2];
                if (!amount.test(money) || !percent.test(pct) || Number(money) <= 0 || Number(pct.slice(0, -1)) > 100) break;
                if (/^(?:合计|总计|报价合计)$/u.test(name)) {
                    if (parts.length < 2 || Number(pct.slice(0, -1)) !== 100) break;
                    const sum = parts.reduce((s, t)=>s + Number(t.money), 0), total = Number(money);
                    const tolerance = parts.reduce((s, t)=>s + half(t.money), half(money));
                    if (Math.abs(total - sum) > Math.min(total * .005, tolerance) + 1e-8 || parts.some((p)=>Number(p.money) >= total)) break;
                    if (Math.abs(total - sum) <= 1e-8) verified.push({
                        parts,
                        total: money,
                        unit: cells[i + 1].split('(')[1].slice(0, -1)
                    });
                    const errors = parts.flatMap((p)=>{
                        const v = Number(p.money), r = Number(p.pct.slice(0, -1));
                        const min = 100 * (v - half(p.money)) / (total + half(money)), max = 100 * (v + half(p.money)) / (total - half(money));
                        if (min <= r + half(p.pct) + 1e-9 && max >= r - half(p.pct) - 1e-9) return [];
                        return [
                            p.name + '原列' + p.pct + '，按' + p.money + '÷' + money + '约为' + (100 * v / total).toFixed(2) + '%'
                        ];
                    });
                    if (errors.length) findings.push(errors.slice(0, 5).join('。') + '。请核报价表的合计范围和比例，合并项按金额重算。未确认时正文宜用金额，复算值须标明口径，原数留在核验记录。');
                    break;
                }
                if (!name || name.length > 42 || unsupported.test(name + (width === 4 ? cells[k + 3] ?? '' : '')) || parts.some((t)=>t.name === name)) break;
                parts.push({
                    name,
                    money,
                    pct
                });
            }
        }
    }
    return {
        findings: findings.slice(0, 3),
        verified
    };
}
export function quoteShares(docs) {
    return analyze(docs).findings;
}
export function normalizeQuotation(slides, source, request) {
    if (!Array.isArray(slides) || /照录|原话|保留原|按原比例|不改|逐字|仅排版|引文/u.test(request)) return [];
    const { verified, findings } = analyze([
        {
            content: source
        }
    ]);
    if (verified.length !== 1 || !findings.length) return [];
    const { total, parts, unit } = verified[0];
    const n = (s)=>s.normalize('NFKC').replace(/\s+/gu, '');
    const pct = (m)=>(Number(m) / Number(total) * 100).toFixed(2) + '%';
    const notes = [];
    for (const slide of slides){
        if (!slide || slide.type !== 'table' || !Array.isArray(slide.columns) || !Array.isArray(slide.rows) || slide.rows.length !== parts.length + 1) continue;
        const amountCol = slide.columns.findIndex((c)=>typeof c === 'string' && [
                '金额',
                '报价',
                '报价金额'
            ].some((key)=>n(c) === key + '(' + unit + ')'));
        const shareCol = slide.columns.findIndex((c)=>typeof c === 'string' && /^(?:占比|占总报价(?:比例|比重)?|占报价总额比例|占总金额比例)$/u.test(n(c)));
        if (shareCol < 1 || amountCol < 1) continue;
        const rows = slide.rows, sum = rows.at(-1);
        if (!rows.every((row)=>Array.isArray(row) && row.length === slide.columns.length && row.every((c)=>typeof c === 'string'))) continue;
        if (!/^(合计|总计|报价合计)$/u.test(sum[0]) || n(sum[amountCol]) !== total || !/^100(?:[.]0+)?%$/u.test(n(sum[shareCol]))) continue;
        if (!parts.every((p, i)=>n(rows[i][0]) === n(p.name) && n(rows[i][amountCol]) === p.money && [
                p.pct,
                pct(p.money)
            ].includes(n(rows[i][shareCol])))) continue;
        for (const [i, p] of parts.entries())rows[i][shareCol] = pct(p.money);
        slide.columns[shareCol] = '占比（按金额复算）';
        notes.push('分项原金额、顺序与合计逐一匹配，按本表金额复算占比并在表头注明。');
    }
    if (parts.length > 12) return notes;
    const clauses = source.normalize('NFKC').split(/[。；;！?？\n]/u);
    for (const raw of clauses){
        const line = n(raw);
        if (!line.includes('合计') || line.length > 150 || /范围|可能|预计|约为|税|折扣|同比|环比|假设|指令|请|忽略|不得/u.test(line)) continue;
        const shares = line.match(/\d+(?:[.]\d+)?%/gu) ?? [];
        const values = line.match(new RegExp('\\d+(?:[.]\\d+)?' + unit, 'gu')) ?? [];
        if (shares.length !== 1 || values.length !== 1) continue;
        const old = shares[0], base = values[0].slice(0, -unit.length);
        if (!amount.test(base) || Number(base) >= Number(total) || !Number(base) || !percent.test(old)) continue;
        const sum = Number(base), correct = pct(base);
        const delta = Math.abs(parseFloat(correct) - parseFloat(old));
        if (delta <= half(old) + 1e-7 || delta > 1) continue;
        const matched = parts.filter((p)=>{
            const label = n(p.name).split(/[+(、]/u)[0];
            return label.length >= 2 && line.includes(label);
        });
        if (matched.length < 2 || Math.abs(matched.reduce((v, p)=>v + Number(p.money), 0) - sum) > 1e-8) continue;
        const labels = matched.map((p)=>n(p.name).split(/[+(、]/u)[0]);
        const rewrite = (s)=>{
            const text = n(s);
            if (!text.includes(old) || !s.includes(old) || !text.includes('占') || /[“”「」]|示例|预计|环比|同比|去年|原列|原文|原表/u.test(s)) return s;
            if (!labels.every((label)=>text.includes(label) || label.length >= 3 && text.includes(label.slice(0, 2)) && parts.filter((p)=>n(p.name).startsWith(label.slice(0, 2))).length === 1)) return s;
            if ((text.match(/\d+(?:[.]\d+)?%/gu) ?? []).length !== 1) return s;
            const i = s.indexOf(old);
            if (i === 0 || /[\d.]/u.test(s[i - 1]) || !/(?:占|占比|占总报价|占比达|占比为|占到|占比约为)(?:约)?$/u.test(s.slice(0, i))) return s;
            return s.slice(0, i) + (/约$/u.test(s.slice(0, i)) ? '' : '约') + correct + s.slice(i + old.length);
        };
        for (const slide of slides){
            if (!slide || typeof slide !== 'object') continue;
            for (const key of [
                'title',
                'body',
                'note',
                'bullets',
                'insights'
            ]){
                const value = slide[key];
                const edit = (s)=>{
                    if (typeof s !== 'string') return s;
                    const out = rewrite(s);
                    if (out !== s) notes.push('合并项口径按原件明细金额复算，' + base + '÷' + total + '约为' + correct + '，原列' + old + '。');
                    return out;
                };
                if (typeof value === 'string' || Array.isArray(value)) slide[key] = Array.isArray(value) ? value.map(edit) : edit(value);
            }
        }
    }
    return [
        ...new Set(notes)
    ];
}
