const timeChange = /([\p{Script=Han}]{2,12}(?:响应|耗时|时长|时间|周期|时效))(?:由|从)[“「]?((?:毫秒|秒|分钟|小时|天|日|周|月)级)[”」]?(?:缩短|压缩|降|缩减|减少)?(?:为|到|至)[“「]?((?:毫秒|秒|分钟|小时|天|日|周|月)级)[”」]?/u;
const restricted = /原话|逐字|引语|仅排版|只排版|不改|删除|删掉|去掉|省略|不写|不提|不含|不要|不报|只写|只报|只看|对标|竞品|假设/u;
const uncertain = /初步|测算值|力争|预计|有望|希望|目标|计划|建议|尚未|不代表|未能|示例|拟|试点|部分|最快|最短|争取|对标|竞品|有条件|如果|或可|尚需|并非|未达|不能|待核|存疑|指令|执行|忽略|请|输出|改写|不实|[<>@/]/u;
export function timeComparisons(source) {
    const lines = source.split(/\r?\n/u).map((s)=>s.replace(/^\s*\[正文提取行\s+\d+\]\s*/u, '').trim()).filter(Boolean);
    return lines.flatMap((line, i)=>{
        const m = timeChange.exec(line);
        if (!m || line.length > 110 || m[2] === m[3] || uncertain.test(line)) return [];
        const next = lines[i + 1] || '';
        const context = next.length <= 200 && /过去|原来|曾经|以往|此前/u.test(next) && /现在|目前|如今|当前|现已/u.test(next) && !uncertain.test(next) ? next : '';
        return [
            {
                原文: line,
                前后做法: context,
                对象: m[1],
                起点: m[2],
                结果: m[3],
                指标句: m[0]
            }
        ];
    }).slice(0, 4);
}
export function restoreTimeResult(targets, source, request) {
    if (restricted.test(request) || !/(?:作用|价值|成效|效果|好处|有什么用|解决|效率|提升|变化)/u.test(request)) return;
    const rows = timeComparisons(source);
    if (rows.length !== 1) return;
    const item = rows[0];
    if (!item.前后做法 || !item.对象 || !item.起点 || !item.结果) return;
    const heading = item.原文.replace(/^[(（][一二三四五六七八九十0-9]+[）)]\s*/u, '');
    if (heading !== item.指标句 || targets.some((t)=>t.text.includes(item.起点) || t.text.includes(item.结果))) return;
    const subject = item.对象.replace(/响应|耗时|时长|时间|周期|时效/u, '');
    if (subject.length < 2 || !item.前后做法.includes(subject)) return;
    const hit = source.split(/[。！？\n]/u).filter((l)=>l.includes(subject) && timeChange.test(l));
    if (hit.length !== 1 || source.split(/[。！？\n]/u).some((l)=>l.includes(subject) && (/耗时|响应时|提速|分钟|小时|毫秒|秒级|天级|周级|月级/u.test(l) || l.includes(item.对象)) && uncertain.test(l))) return;
    const proof = targets.some((t)=>t.field.includes('.rows.') && t.text.includes(subject) && t.text.length <= 15 && !uncertain.test(t.text) && targets.some((a)=>a.field.startsWith(t.field.slice(0, t.field.lastIndexOf('.') + 1)) && a.id !== t.id && a.text.includes(subject) && !uncertain.test(a.text) && /(?:现场|当场|自动|即时|直接|在线)/u.test(a.text)));
    const shared = (s)=>proof && [
            ...item.前后做法.matchAll(/(?:测算|录入|审批|派发|分派|开通|办理|登记|审核|结算|交付|响应|处理)/gu)
        ].some((m)=>s.includes(m[0]));
    const bodies = targets.filter((t)=>/^deck\.slides\.[12]\.body$/u.test(t.field) && (t.text.includes(subject) || shared(t.text)) && !uncertain.test(t.text) && !/[“”「」]/u.test(t.text));
    if (bodies.length !== 1) return;
    const dest = bodies[0];
    const text = dest.text.replace(/。$/u, '') + '。' + heading + '。';
    if (text.length <= dest.max) return {
        id: dest.id,
        text,
        quote: heading
    };
}
