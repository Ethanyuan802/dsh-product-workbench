const phase = /^(?:需求评审中|评审中|研发中|开发中|排期开发中|联调中|测试中|验证中|待上线|已完成开发|已完成|已上线|已验收|已发布|实施中)$/u;
const unsafe = /(?:https?:|@|[/\\](?:Users|home|tmp|var)|密码|密钥|令牌|电话|身份证|手机号|token\s*[:=]|\d{11})/iu;
const compact = (s)=>s.normalize('NFKC').replace(/\s+/gu, '');
const stages = /(?:需求评审中|评审中|研发中|开发中|联调中|测试中|验证中|待上线|已完成开发|已完成|已上线|已验收|已发布|实施中)/gu;
function records(evidence) {
    const rows = [];
    for (const doc of evidence)for (const line of doc.content.split(/\r?\n/u)){
        if (!line.includes('\t') || line.length > 450 || unsafe.test(line)) continue;
        const cells = line.replace(/^\s*\[[^\]]{1,90}\]\s*/u, '').split('\t').map(compact);
        const state = cells.filter((v)=>phase.test(v));
        if (state.length !== 1) continue;
        const name = cells.find((v)=>v.length >= 3 && v.length <= 80 && !phase.test(v) && !/^\d+$/u.test(v));
        if (name) rows.push({
            name,
            state: state[0]
        });
    }
    return rows;
}
export function sourceStageChecks(targets, evidence) {
    const rows = records(evidence);
    if (rows.length < 2 || new Set(rows.map((r)=>r.state)).size < 2) return [];
    const checks = [];
    for (const t of targets){
        if (!/\.(?:title|body|bullets\.\d+|note|insights\.\d+)$/u.test(t.field) || !t.text.match(stages)) continue;
        const terms = compact(t.text).replace(stages, ' ').match(/[\p{L}]{2,}/gu) ?? [];
        const matches = rows.filter((r)=>terms.some((term)=>{
                for(let i = 0; i < term.length - 1; i++){
                    const token = term.slice(i, i + 2);
                    if (!/事项|能力|优化|问题|提升|工作|需求|项目|方面|功能|进行|相关|当前|支持|已经|进度|完成|产品|使用|开展/u.test(token) && r.name.includes(token)) return true;
                }
                return false;
            }));
        if (matches.length > 1 && new Set(matches.map((m)=>m.state)).size > 1) checks.push({
            id: t.id,
            原件同一行: matches.slice(0, 6)
        });
        if (checks.length === 5) break;
    }
    return checks;
}
export function changedScope(a, b) {
    const failure = (s)=>[
            ...s.matchAll(/(下单|订购|创建|支付|发货|安装|开通|登录|部署|申请|审批|提交|交付|验收|测试|连接|认证)(?:时|后|可能|发生|会|出现|操作|任务|流程|仍|存在|导致|了){0,3}失败(?!提示|原因分类|重试机制)/gu)
        ].map((m)=>m[1]).sort().join(',');
    if (failure(a) && failure(b) && failure(a) !== failure(b)) return '失败环节发生变化';
    if (/\d+\s*人/u.test(a) && /广义|含外包|含支撑|含运营|全口径/u.test(a) && !/广义|含外包|含支撑|含运营|全口径/u.test(b)) return '人员统计范围被移除';
    const x = a.match(stages) ?? [], y = b.match(stages) ?? [];
    if (x.length && y.length && x.sort().join(',') !== y.sort().join(',')) return '分项进展有变化';
    return;
}
export function expandsStage(before, after, evidence) {
    if (evidence.length !== 1 || after.length > 180) return false;
    const old = compact(before), fresh = compact(after);
    const split = (s)=>s.split(/[,。;!?:]/u);
    const a = split(old), b = split(fresh);
    while(a.length && a[0] === b[0]){
        a.shift();
        b.shift();
    }
    while(a.length && a.at(-1) === b.at(-1)){
        a.pop();
        b.pop();
    }
    if (a.length !== 1 || b.length < 2 || b.length > 4 || !a[0] || !b.every(Boolean)) return false;
    if ([
        a[0],
        ...b
    ].some((t)=>!/^[\p{Script=Han}]{3,30}$/u.test(t) || /未|尚|预计|可能|待|计划|部分|仅|试点|拟|目标|约|已|不|首批|承诺|将于/u.test(t))) return false;
    const labels = records(evidence);
    const prior = a[0].match(stages);
    if (!prior || prior.length !== 1 || !a[0].endsWith(prior[0])) return false;
    const topic = a[0].slice(0, -prior[0].length);
    if (topic.length < 2) return false;
    const relevant = labels.filter((x)=>x.name.includes(topic));
    if (relevant.length !== b.length || new Set(relevant.map((x)=>x.name)).size !== b.length || new Set(relevant.map((x)=>x.state)).size < 2) return false;
    if (!relevant.some((x)=>x.state.endsWith(prior[0]))) return false;
    const expected = relevant.map((r)=>r.name + r.state);
    return expected.sort().join('|') === b.sort().join('|');
}
