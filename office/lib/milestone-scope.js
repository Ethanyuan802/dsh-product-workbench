import { personalCause } from './report-privacy.js';
const quarter = /(?<![a-z])Q\s*([1-4])(?![a-z\d])|第?([一二三四1-4])季度/giu;
const unsafe = /(?:https?:|[/\\](?:Users|home|private|tmp|var)[/\\]|[a-z]:[/\\]|@|\d{11}|密码|口令|密钥|令牌|身份证|电话|手机号|联系人|token\s*[=:]|api[_-]?key|bearer\s|〔已略去)/iu;
const generic = /^(?:完成|计划|开展|推进|落实|实现|工作|年度|目标|任务|本年|全年|季度|重点|优化|提升|持续|支持|相关|项目|能力|进行|建设|完善|安排|包括|以及|同时|通过|主要|方面|功能)$/u;
const norm = (s)=>s.normalize('NFKC').replace(/\s+/gu, '').toLowerCase();
function periods(text) {
    const marks = [
        ...text.matchAll(quarter)
    ];
    return marks.map((m, i)=>{
        const n = m[1] ?? m[2];
        const q = Number(n) || '一二三四'.indexOf(n) + 1;
        const raw = text.slice(m.index, marks[i + 1]?.index).trim().replace(/[；;]+$/u, '');
        return {
            q,
            raw,
            body: norm(raw.slice(m[0].length))
        };
    });
}
function milestones(evidence) {
    const rows = [];
    for (const doc of evidence.slice(0, 4)){
        let column = -1;
        for (const line of doc.content.slice(0, 24000).split(/\r?\n/u)){
            if (!line.includes('\t')) {
                column = -1;
                continue;
            }
            const cells = line.replace(/^\[正文提取行 \d+\] */u, '').split('\t').map((c)=>c.trim());
            const header = cells.findIndex((c)=>/^(?:年度|全年)(?:重点|主要)?(?:工作|任务|计划|目标)(?:内容|安排)?$/u.test(c));
            if (header >= 0) {
                column = header;
                continue;
            }
            if (unsafe.test(line.normalize('NFKC')) || personalCause(line)) continue;
            for (const [index, cell] of cells.entries()){
                const parts = periods(cell);
                if (!parts.length || index === column) continue;
                const annual = cells[column >= 0 ? column : index - 1];
                const undated = (s)=>!periods(s).length && !/\d+月|上半年|下半年/u.test(s);
                const work = annual && annual.length >= 4 && undated(annual) ? annual : '';
                const unassigned = norm([
                    work,
                    ...cell.split(/[。！？；;]/u).filter(undated)
                ].join('。'));
                for (const p of parts){
                    const raw = p.raw.match(/^[^。！？；;]*[。！？]?/u)[0].trim();
                    const body = periods(raw)[0]?.body;
                    if (body && body.length >= 2 && raw.length <= 100) rows.push({
                        unassigned,
                        q: p.q,
                        raw,
                        body
                    });
                }
            }
        }
    }
    return rows;
}
export function milestoneScope(targets, evidence) {
    const hints = [];
    const rows = milestones(evidence);
    if (!rows.length) return hints;
    const table = new Map();
    for (const t of targets.slice(0, 1000)){
        const base = t.field.match(/^(.+[.]rows[.]\d+)[.]\d+$/u)?.[1];
        if (!base) continue;
        const row = table.get(base) ?? [];
        row.push(t);
        table.set(base, row);
    }
    const combined = [
        ...table.values()
    ].filter((r)=>r.length > 1 && /^(?:Q[1-4]|第?[一二三四1-4]季度)$/iu.test(r[0].text.trim())).map((r)=>({
            ...r[0],
            text: r.map((t)=>t.text).join(' ')
        }));
    for (const t of [
        ...combined,
        ...targets.slice(0, 1000)
    ]){
        if (unsafe.test(t.text.normalize('NFKC')) || personalCause(t.text)) continue;
        for (const part of periods(t.text.slice(0, 500))){
            const terms = new Set(Array.from(part.body.matchAll(/(?=([\p{Script=Han}]{2}))/gu), (m)=>m[1]).filter((s)=>!generic.test(s)));
            for (const row of rows){
                if (part.q !== row.q || row.body.includes(part.body)) continue;
                const shared = [
                    ...terms
                ].filter((s)=>row.body.includes(s));
                const extra = [
                    ...terms
                ].filter((s)=>!row.body.includes(s) && row.unassigned.includes(s));
                if (!extra.length || !shared.length && extra.length < 2) continue;
                if (hints.some((h)=>h.id === t.id && h.季度原句 === row.raw)) continue;
                hints.push({
                    id: t.id,
                    未标时点用词: extra.slice(0, 4),
                    季度原句: row.raw,
                    核查: '按同一行季度原句核对并修正。年度工作、后续独立句未注明时点的动作不得并入该季。'
                });
                if (hints.length >= 4) return hints;
            }
        }
    }
    return hints;
}
