const norm = (s)=>s.normalize('NFKC').replace(/[\s。，、；：,:;]/gu, '');
const label = /^(?:当前|工作|任务|资源|事项|需求|协调|保障|所需|具体|类别|内容|类型|项目|对象|名称|问题|安排|材料|需|项)+$/u;
export function trimRepetition(slide, check) {
    const changes = [];
    const note = slide.note;
    if (slide.type === 'table' && typeof note === 'string' && /^(?:上述|以上)(?:各项|事项|工作|安排|内容)(?:均|均属|均为|为|属于|是)(?:下月|后续|下一步|下阶段|下一阶段)(?:重点|工作|计划|安排|任务)+[。]?$/u.test(note) && /计划|下一步|下月|后续/u.test(String(slide.title))) {
        delete slide.note;
        try {
            check();
            changes.push('移除只复述计划标题的附注');
        } catch  {
            slide.note = note;
        }
    }
    const cols = slide.columns, rows = slide.rows;
    if (slide.type === 'table' && Array.isArray(cols) && cols.length >= 3 && label.test(String(cols[0])) && Array.isArray(rows) && rows.length >= 2 && rows.every((row)=>Array.isArray(row) && row.length === cols.length && typeof row[0] === 'string' && typeof row[1] === 'string' && row[0].length > 2 && /^(?:统筹|协调|落实|申请|准备|提供|安排|组织|完善|推进)/u.test(row[1]) && (norm(row[1].slice(2)) === norm(row[0]) || /^资源项|^所需资源/u.test(cols[0]) && norm(row[1].slice(2)).endsWith(norm(row[0]))))) {
        slide.columns = cols.slice(1);
        slide.rows = rows.map((r)=>r.slice(1));
        try {
            check();
            changes.push('合并逐行复述的事项与安排');
        } catch  {
            slide.columns = cols;
            slide.rows = rows;
        }
    }
    if (slide.type === 'table' && cols === slide.columns && Array.isArray(cols) && cols.length === 3 && Array.isArray(rows) && rows.length >= 2 && rows.every((r)=>Array.isArray(r) && r.length === 3 && r.every((t)=>typeof t === 'string'))) {
        const stage = cols.findIndex((c)=>/^(?:实施|项目|工作|推进)?阶段$/u.test(c));
        const date = cols.findIndex((c)=>/^(?:时间|时间节点|日期|起止时间)$/u.test(c));
        if (stage >= 0 && date >= 0 && stage < 2 && date < 2 && /进展|成果|结果|完成情况|达成情况|交付/u.test(cols[2])) {
            const covered = (r)=>{
                const phase = norm(r[stage]), state = norm(r[2]);
                return phase.length >= 3 && (state.includes(phase) || state.replace(/的|已|完成|能力/gu, '') === phase.replace(/的|已|完成|能力/gu, ''));
            };
            if (rows.some(covered)) {
                const next = rows.map((r)=>[
                        r[date],
                        covered(r) ? r[2] : r[stage] + '，' + r[2]
                    ]);
                slide.columns = [
                    cols[date],
                    cols[2]
                ];
                slide.rows = next;
                try {
                    check();
                    changes.push('合并重复的时间表阶段与结果');
                } catch  {
                    slide.columns = cols;
                    slide.rows = rows;
                }
            }
        }
    }
    if (slide.type === 'chart-with-insights' && typeof slide.body === 'string' && Array.isArray(slide.insights)) {
        const original = slide.body;
        const chunks = original.match(/[^。；]+[。；]?/gu) ?? [];
        const kept = chunks.filter((v)=>norm(v).length < 10 || !slideInsightsMatch(slide.insights, v));
        if (kept.length && kept.length < chunks.length) {
            slide.body = kept.join('').replace(/；$/u, '。');
            try {
                check();
                changes.push('图注不重复解读区完整原句');
            } catch  {
                slide.body = original;
            }
        }
    }
    if (slide.type === 'table' && cols === slide.columns && Array.isArray(cols) && cols.length >= 3 && Array.isArray(rows) && rows.length >= 3 && rows.every((r)=>Array.isArray(r) && r.length === cols.length) && !slide.note) {
        const i = cols.length - 1, c = cols[i], value = rows[0][i];
        if (typeof c === 'string' && typeof value === 'string' && /(?:提交|安排|交付|要求|时间|进度|状态|用途)/u.test(c) && value.length >= 4 && value.length + c.length <= 42 && rows.every((r)=>r[i] === value)) {
            slide.columns = cols.slice(0, i);
            slide.rows = rows.map((r)=>r.slice(0, i));
            slide.note = '各项' + c + '均为' + value;
            try {
                check();
                changes.push('将逐行相同的要求改为全表说明');
            } catch  {
                slide.columns = cols;
                slide.rows = rows;
                delete slide.note;
            }
        }
    }
    const body = slide.body, bullets = slide.bullets;
    if (slide.type === 'key-message' && typeof body === 'string' && Array.isArray(bullets) && bullets.length > 1 && bullets.every((s)=>typeof s === 'string')) {
        const sentences = body.split(/[。；]/u).map(norm);
        const keep = bullets.filter((t)=>{
            const s = norm(t.replace(/^(?:具体安排|主要工作|实际作用|预期用途|应用方向|实际进展|工作进展|工作目的)[：:]/u, ''));
            return s.length < 10 || !sentences.some((v)=>v === s || /^为|^用于/u.test(s) && v.endsWith(s) && !/(?:不|未|拟|预计|计划|建议|待|仅|尚|若|但|涉及|目标|避免|不能)/u.test(v));
        });
        if (keep.length && keep.length < bullets.length) {
            slide.bullets = keep;
            try {
                check();
                changes.push('合并首段已说明的同义条目');
            } catch  {
                slide.bullets = bullets;
            }
        }
    }
    return changes;
}
function slideInsightsMatch(items, v) {
    return Array.isArray(items) && items.some((i)=>typeof i === 'string' && i.split(/[，。；]/u).some((c)=>norm(c) === norm(v)));
}
export function planPeriods(slides, source, request, check) {
    const changes = [];
    if (!Array.isArray(slides) || /逐字|原话|照录|保留|不改|只排版|另拟|改为|改成|展望|长期|全年|规划/u.test(request)) return changes;
    const periods = new Set(Array.from(source.matchAll(/(?:^|[。\n、）)\]：: ])(下月|下周|下季度)(?:工作)?(?:计划|安排|重点)/gu), (m)=>m[1]));
    if (periods.size !== 1 || reportingPeriods(source).length > 1 || /中长期|远期|明年|下半年|次年度|下一年度|后续阶段|下阶段工作|后续工作计划/u.test(source)) return changes;
    const period = Array.from(periods)[0];
    for (const [i, s] of slides.entries()){
        if (!s || s.type !== 'table' || typeof s.title !== 'string' || !Array.isArray(s.columns) || !Array.isArray(s.rows)) continue;
        if (!/^(?:下一步|下阶段|后续|下一阶段)(?:重点)?(?:工作)?(?:计划|安排|重点)$/u.test(s.title.trim())) continue;
        if (/\d+年|\d+月|本周|本月|本季|当前|对比|实际完成|规划|中长期/u.test(JSON.stringify(s.rows))) continue;
        const old = s.title, labels = s.columns;
        const scoped = (text)=>text.replace(/^(?:下一步|下一阶段|下阶段|后续)/u, period);
        s.title = scoped(old);
        s.columns = labels.map((c)=>/^(?:下一步|下一阶段|下阶段|后续)(?:工作|具体)?(?:安排|计划|重点)$/u.test(c) ? scoped(c) : c);
        try {
            check();
            changes.push('第' + (i + 1) + '页按原件保留' + period + '计划限定');
        } catch  {
            s.title = old;
            s.columns = labels;
        }
    }
    return changes;
}
export function reportingPeriods(source) {
    const sections = [];
    let capturing = false;
    for (const raw of source.split(/\n/u)){
        const line = raw.replace(/^\s*\[[^\]]{1,100}\]\s*/u, '').trim();
        const heading = /^(?:(\d{4})年)?(1[012]|[1-9])月(?:研发项目|项目|工作|研发)?月报$/u.exec(line);
        if (heading) {
            sections.push({
                period: line,
                coordination: []
            });
            capturing = false;
            continue;
        }
        const last = sections.at(-1);
        if (!last) continue;
        if (/^[一二三四五六七八九十]+[、.．]/u.test(line)) {
            capturing = /协调|问题|困难/u.test(line);
            continue;
        }
        if (capturing && line && last.coordination.length < 3) last.coordination.push(line.slice(0, 150));
    }
    return sections.slice(-12);
}
export function historicalRequest(before, source) {
    const periods = reportingPeriods(source);
    if (periods.length < 2 || !/(?:需协调|需提供|需申请|需要协调)/u.test(before)) return;
    const split = periods.map((p)=>/^(?:(\d{4})年)?(1[012]|[1-9])月/u.exec(p.period));
    if (split.some((m)=>!m) || new Set(split.map((m)=>m[1])).size !== 1) return;
    const months = split.map((m)=>Number(m[2]));
    if (new Set(months).size !== periods.length) return;
    const hit = /^((?:[^，。；]+[，；])?)(?:本期|当前|目前|本月)?((?:需协调|需提供|需申请|需要协调)[^，。；、]{4,32})([。]?)$/u.exec(before);
    if (!hit || /本期|本月|目前|当前|\d|尚未|仍需|暂|未|若|如|待|不|无|仅|尚|原话/u.test(hit[1] + hit[2])) return;
    const matches = periods.flatMap((p, i)=>p.coordination.some((c)=>c.replace(/^[\s•-]*/u, '').split(/[，；。]/u)[0] === hit[2]) ? [
            months[i]
        ] : []);
    if (matches.length !== 1 || matches[0] === Math.max(...months)) return;
    return hit[1] + String(matches[0]) + '月提出' + hit[2] + hit[3];
}
