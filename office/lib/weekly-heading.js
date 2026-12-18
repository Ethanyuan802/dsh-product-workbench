const normalize = (s)=>s.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
function versions(text) {
    return Array.from(text.normalize('NFKC').matchAll(/(?<![A-Za-z0-9_.-])[A-Za-z][A-Za-z0-9_-]{1,24}[ \t]+v?\d{1,3}(?:\.\d{1,4}){1,3}(?![A-Za-z0-9_.-])/giu), (m)=>normalize(m[0]));
}
function sections(source) {
    const result = [];
    for (const raw of source.split(/\r?\n/u)){
        const line = raw.replace(/^\s*\[[^\]]{1,100}\]\s*/u, '').trim();
        const heading = /^([一二三四五六七八九十]+)[、．.]\s*(.*)$/u.exec(line);
        if (heading) {
            if (heading[1] !== '一二三四五六七八九十'[result.length]) return [];
            result.push({
                name: heading[2].trim(),
                keys: new Set()
            });
        } else for (const v of versions(line))result.at(-1)?.keys.add(v);
    }
    return result;
}
export function restoreHeadings(slides, source, request, check) {
    const changes = [];
    if (!Array.isArray(slides) || !/周报|本周|下周/u.test(source + request) || /逐字|原话|原文|照录|保留|不改|勿改|不动|只排版|原样|禁止修改|不要修改|匿名|脱敏|隐去/u.test(request)) return changes;
    const groups = sections(source);
    if (groups.length < 2) return changes;
    for (const group of groups){
        const name = group.name;
        if (!/^[\p{L}\d _-]{2,16}(?:产品|系统|平台|客户端|软件|工具)$/u.test(name) || /本周|下周|其他|各类|相关|重点|多个|主要|全部|工作计划|工作进展/u.test(name)) continue;
        if (normalize(JSON.stringify(slides)).includes(normalize(name))) continue;
        const unique = [
            ...group.keys
        ].filter((k)=>!groups.some((g)=>g !== group && g.keys.has(k)));
        if (!unique.length) continue;
        const matches = (value)=>{
            if (typeof value !== 'string') return false;
            const vs = versions(value);
            return vs.length === 1 && unique.includes(vs[0]) && !groups.some((g)=>g !== group && g.name && normalize(value).includes(normalize(g.name)));
        };
        const index = slides.findIndex((s)=>s && [
                'table',
                'flow',
                'alternatives',
                'key-message',
                'chart-with-insights'
            ].includes(s.type) && matches(s.title));
        const page = slides[index];
        const attempt = (i, apply, undo)=>{
            apply();
            try {
                check();
            } catch  {
                undo();
                return false;
            }
            changes.push('第' + (i + 1) + '页按周报原件补充产品名称“' + name + '”');
            return true;
        };
        const prefix = name + ' ';
        const title = page?.title;
        if (page && Array.from(prefix + title).length <= 28) {
            attempt(index, ()=>{
                page.title = prefix + title;
            }, ()=>{
                page.title = title;
            });
            continue;
        }
        const summaries = slides.flatMap((s, i)=>s?.type === 'key-message' && Array.isArray(s.bullets) ? s.bullets.flatMap((v, j)=>matches(v) && typeof v === 'string' && Array.from(prefix + v).length <= 42 ? [
                    {
                        i,
                        j,
                        v
                    }
                ] : []) : []);
        if (summaries.length === 1) {
            const { i, j, v } = summaries[0], items = slides[i].bullets;
            attempt(i, ()=>{
                items[j] = prefix + v;
            }, ()=>{
                items[j] = v;
            });
            continue;
        }
        if (page?.type === 'table' && !('note' in page)) {
            const parts = /^([^，]+)，([^，]+)$/u.exec(title);
            if (!parts || !matches(parts[1]) || Array.from(prefix + parts[1]).length > 28 || /尚未|仍未|但|仅|前提|除外|限制|取决于|暂未|待确认/u.test(parts[2])) continue;
            attempt(index, ()=>{
                page.title = prefix + parts[1];
                page.note = parts[2];
            }, ()=>{
                page.title = title;
                delete page.note;
            });
        }
    }
    return changes;
}
