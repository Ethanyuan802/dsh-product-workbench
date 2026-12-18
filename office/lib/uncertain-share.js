const norm = (s)=>s.normalize('NFKC').replace(/\s+/gu, '').replace(/[–—－~至]/gu, '-');
const figure = /^(?:约|大约)?(\d{1,3}(?:\.\d+)?%(?:-\d{1,3}(?:\.\d+)?%)?)$/u;
const allocation = /(?:计收|分配|分成|分摊|归集|结算|承担|列支|划转|计入|列入)$/u;
export function optionalShare(text, request, sources, issues) {
    if (!sources.length || /逐字|原话|引语|不改|保留|照录|所有数字|全部数据|比重|分母|比例|占比|仅排版/u.test(request)) return;
    if (/[“”「」]|占|比例|比重|比率|分母|为基数|不低于|不得|不超过|至少|上限|下限|合同约定/u.test(text)) return;
    const parts = text.split(/([；;。])/u);
    const hits = [];
    for (const [i, part] of parts.entries()){
        const m = /^([^()（）%％!?？：:]{5,75}?)(?:[（(]([^()（）]+)[)）]|((?:大?约)?\s*\d[\d.％%—－–~至\s-]*[%％]))$/u.exec(part.trim());
        if (!m) continue;
        const subject = m[1].trim(), raw = m[2] ?? m[3];
        if (!allocation.test(subject)) continue;
        const value = figure.exec(norm(raw))?.[1];
        if (!value) continue;
        const stem = norm(subject).split(/[,，、]/u).at(-1).slice(-5);
        if (stem.length < 5) continue;
        const match = (s)=>norm(s).replace(/[()]/gu, '').replace(/大?约/gu, '').includes(stem + value);
        if (!sources.some((s)=>s.split(/[。；\n]/u).some((part)=>match(part) && !/占|分母|以.+为基数/u.test(part)))) continue;
        if (!issues.some((s)=>match(s) && /分母|统计对象|计算基数|比例基数/u.test(s) && !/分母(?:已|明确|为)|已明确/u.test(s))) continue;
        hits.push({
            i,
            subject,
            value: raw.replace(/^大?约/u, '')
        });
    }
    if (hits.length !== 1) return;
    const hit = hits[0];
    parts[hit.i] = hit.subject;
    return {
        text: parts.join(''),
        value: hit.value
    };
}
