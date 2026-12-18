const status = /未|没有|无法|不(?:能|可|支持|予)|尚待|待办|失败|取消|暂停|已|待确认/u;
const conditions = /若|如果|除非|待|视情况|前提|取决于|争取|力争|拟|有望|预计|通过后|完成后|审批后|批准后|获批后|[？?]/u;
const kind = /(?:插件|模块|系统|平台|组件|接口|服务|应用|工具|设备|项目|产品)$/u;
export function restorePlan(text, source, context) {
    if (!/未/u.test(text) || /若|如果|除非|假如|一旦|仅当|是否|[？?“”「」]/u.test(text)) return text;
    const parts = text.split(/([，,。；;])/u);
    const candidates = parts.flatMap((part, i)=>{
        const m = /^(\s*)([\p{L}\d-]{0,30}?)(?:目前|当前|现阶段)?(?:尚未|暂未|还未|仍未|未)([\p{Script=Han}]{2,5})(\s*)$/u.exec(part);
        return m ? [
            {
                i,
                left: m[1],
                subject: m[2],
                action: m[3],
                right: m[4]
            }
        ] : [];
    });
    if (candidates.length !== 1) return text;
    const { i, left, subject, action, right } = candidates[0];
    const result = /^(.+?)((?:形成|完成)(?:设计|方案|原型|报告|文档))(?:但|却|而)$/u.exec(subject);
    const labels = new Set((context.split(/[|｜]/u)[0] ?? '').split(/[\s|｜:：,，;；。/【】\[\]"]/u));
    const lines = source.split(/\r?\n/u).map((s)=>s.replace(/^\s*\[[^\]]{1,100}\]\s*/u, '').trim());
    const hits = [];
    const results = [];
    if (new Set(source.match(/下月|下周|下季度/gu)).size !== 1) return text;
    let period = '';
    for (const line of lines){
        if (/^[一二三四五六七八九十]+[、.．]|月报$|周报$|^(?:本月|本周|本季度|当前|问题|风险|需协调|附录|其他事项|后续工作|下一阶段|上月|上周)/u.test(line)) period = '';
        const clean = line.replace(/^(?:[一二三四五六七八九十\d]+[、.．]|[（(][一二三四五六七八九十\d]+[）)]|[-•])\s*/u, '');
        const heading = /^(下月|下周|下季度)(?:重点)?(?:工作)?(?:计划|安排|重点)[：:…\s。]*/u.exec(clean);
        if (heading) period = heading[1];
        const body = clean.slice(heading?.[0].length ?? 0);
        if (conditions.test(body)) {
            period = '';
            continue;
        }
        if (result && !period && !/计划|拟|下月|下周|下季度|将于|下一步|后续/u.test(body)) results.push(...body.split(/[，,。；;]/u).map((s)=>s.trim()));
        if (!body.includes(action)) continue;
        for (const clause of body.split(/[，,。；;]/u)){
            const m = /^(下月|下周|下季度)?((?:计划)?(?:继续)?(?:推进|开展|启动|完成|实施|组织|安排))([\p{L}\d、-]{2,80})$/u.exec(clause.trim());
            if (!m || !(m[1] || period)) continue;
            const at = m[3].indexOf(action);
            const name = m[3].slice(0, at), tail = m[3].slice(at + action.length);
            if (at < 2 || /和|及|或|与|等|部分|仅|尚未|暂未|、/u.test(name) || !/^(?:$|(?:和|以及|及|与|、).+)/u.test(tail)) continue;
            const sameSubject = result ? [
                name,
                name.replace(kind, '')
            ].includes(result[1]) : subject ? subject === name : labels.has(name);
            if (!sameSubject) continue;
            hits.push({
                name,
                prefix: (m[1] || period) + m[2],
                tail
            });
        }
    }
    if (hits.length !== 1) return text;
    const { name, prefix, tail } = hits[0];
    const short = name.replace(kind, '') || name;
    const clauses = lines.flatMap((line)=>line.split(/[，,。；;]/u).map((s)=>s.trim()));
    if (clauses.some((s)=>status.test(s) && (s.includes(name) || s.includes(short + action) || s.includes(action) && (s.includes(short) || /^(?:目前|当前|现阶段)?(?:尚未|暂未|还未|仍未|未|没有|已|无法)/u.test(s))))) return text;
    if (result) {
        const verb = result[2].slice(0, 2), artifact = result[2].slice(2);
        if (!results.some((s)=>!status.test(s) && s.endsWith(artifact) && (s.startsWith(verb + name) || s.startsWith(name + verb)))) return text;
        parts[i] = left + result[1] + result[2] + '，' + prefix + action + right;
    } else if (!subject && i === 0 && /^[，,；;]$/u.test(parts[1]) && /^\s*(?:下月|下周|下季度)/u.test(parts[2])) {
        if (![
            name,
            short
        ].some((n)=>parts[2]?.trim() === prefix + n + action + tail)) return text;
        return left + parts.slice(2).join('');
    } else {
        parts[i] = left + prefix + subject + action + right;
    }
    return parts.join('');
}
