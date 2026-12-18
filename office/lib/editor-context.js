const limits = [
    /预计|拟于|计划|拟开展|有望|目标|建议|拟将|拟在|拟对|拟向|拟建|拟新增|拟完成|待定/u,
    /未(?!来)|无法|失败|不支持|不具备|不能|不适用|尚待|待确认|待验收|待验证/u,
    /仅|局部|部分|首批|特定|限于|限在|试点|试用|试行|试运行|样本/u,
    /前提|同时满足|只有|方可|才可|必须|除外|除非|不含|不计|不包括|不纳入/u,
    /最多|至多|上限|不超过|以下|≤/u,
    /至少|下限|不低于|以上|≥/u,
    /约(?=\d)|近(?=\d)|左右|大约/u,
    /同比/u,
    /环比/u
];
const directions = [
    /增加|增长|提高|提升|上升|增至|升至|扩大|上调/u,
    /减少|下降|降低|缩短|降至|减至|下调|下滑/u,
    /持平|不变/u,
    /(?:增|升|降|减|提高|提升|降低|增长|缩短|下降|增加|减少)[至到](?=\d)/u
];
const generic = /^(?:同比|环比|达到|完成|累计|共计|净增|本月|当月|今年|预计|计划|目标|超过|实现|本年|去年|相比|合计|分别|数量|总计|为准)$/u;
const sensitive = /(?:https?:\/\/|[/\\](?:Users|home|private|tmp|var)[/\\]|[a-z]:[/\\]|@|\d{11}|密码|口令|密钥|令牌|身份证|手机号|token\s*[=:]|api[_-]?key|bearer\s)/iu;
function features(text) {
    const s = text.normalize('NFKC').replace(/\s+/gu, '').toLowerCase();
    const words = new Set();
    for (const m of s.matchAll(/(?=([\p{L}]{2}))/gu)){
        const word = m[1];
        if (!generic.test(word) && !directions.some((rule)=>rule.test(word))) words.add(word);
    }
    const amounts = s.match(/\d+(?:\.\d+)?(?:[万亿])?(?:个百分点|百分点|小时|分钟|个月|工作日|[%年月日天元人户家台套个项次省市件笔倍份类])?/gu) ?? [];
    return {
        s,
        words,
        amounts,
        keys: [
            ...words,
            ...new Set(amounts)
        ]
    };
}
export function sourceSignals(targets, evidence) {
    const index = new Map();
    const rows = [];
    let remaining = 24000;
    for (const doc of evidence.slice(0, 4)){
        const part = doc.content.slice(0, remaining);
        remaining -= part.length;
        for (const line of part.split(/[。！？\r\n]/u)){
            const raw = line.replace(/^\s*\[[^\]]{1,120}\]\s*/u, '').trim();
            if (raw.length < 4 || sensitive.test(raw.normalize('NFKC'))) continue;
            for(let start = 0; start < raw.length; start += 140){
                const excerpt = raw.slice(start, start + 180), f = features(excerpt);
                const id = rows.push({
                    raw: excerpt,
                    f
                }) - 1;
                for (const key of f.keys){
                    const ids = index.get(key) ?? [];
                    if (ids.length < 65) ids.push(id);
                    index.set(key, ids);
                }
                if (start + 180 >= raw.length) break;
            }
        }
        if (!remaining) break;
    }
    if (!rows.length) return [];
    const ranked = [];
    for (const target of targets.slice(0, 1000)){
        const t = features(target.text.slice(0, 360));
        const hits = new Map();
        for (const key of t.keys){
            const ids = index.get(key);
            if (!ids || ids.length > 64) continue;
            for (const id of ids){
                const hit = hits.get(id) ?? {
                    shared: 0,
                    anchors: 0
                };
                if (t.words.has(key)) hit.shared++;
                else hit.anchors++;
                hits.set(id, hit);
            }
        }
        let best = -1, match = 0;
        for (const [id, { shared, anchors }] of hits){
            const f = rows[id].f;
            if (shared < 1 || !anchors && (shared < 3 || shared < .32 * t.words.size)) continue;
            const score = (shared + anchors * 2) / (t.keys.length + f.keys.length * .25);
            if (score > match) {
                best = id;
                match = score;
            }
        }
        if (best < 0) continue;
        const { raw, f } = rows[best];
        if (f.s === t.s) continue;
        const title = /(?:^|\.)(?:title|headings)(?:\.|$)/iu.test(target.field);
        const checks = [];
        if (limits.some((rule)=>rule.test(f.s) && !rule.test(t.s))) checks.push('限定词、适用范围及状态');
        if (t.amounts.length || f.amounts.length) {
            if (directions.some((rule)=>rule.test(f.s) !== rule.test(t.s))) checks.push('增减方向及变化量与结果值');
            if (t.amounts.join('|') !== f.amounts.join('|')) checks.push('数量、单位和统计对象');
        }
        if (title && !f.s.includes(t.s)) checks.push('标题结论是否有原文支持');
        if (!checks.length) continue;
        ranked.push({
            score: checks.length + (title ? 1 : 0) + match,
            signal: {
                id: target.id,
                原文: raw,
                核查: checks.join('、')
            }
        });
    }
    const out = [];
    for (const { signal } of ranked.sort((a, b)=>b.score - a.score)){
        if (out.some((v)=>v.原文 === signal.原文) || JSON.stringify([
            ...out,
            signal
        ]).length >= 2100) continue;
        out.push(signal);
        if (out.length >= 8) break;
    }
    return out;
}
