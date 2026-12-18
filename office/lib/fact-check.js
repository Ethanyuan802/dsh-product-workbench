export function checkRatios(text) {
    const warnings = new Set();
    const raw = text.normalize('NFKC').replace(/(?<=\d),(?=\d{3}(?!\d))/gu, '').replace(/[ \t]/gu, '');
    function check(base, n, claim, change = false) {
        const a = Number(base), b = Number(n);
        if (!Number.isFinite(a + b) || warnings.size >= 5) return;
        if (!a) {
            warnings.add('分母或基期为零，不能据此计算百分比。');
            return;
        }
        const value = (change ? Math.abs(a - b) : b) / a * 100;
        const digits = Math.min(6, claim.split('.')[1]?.length ?? 0);
        if (Math.abs(Number(claim) - value) > .5 * 10 ** -digits + 1e-8) warnings.add('原文“' + claim + '%”与' + (change ? '基期 ' + base + '、本期 ' + n : n + '÷' + base) + '不符，复算为 ' + Number(value.toFixed(4)) + '%。请核对原始口径。');
    }
    for (const sentence of raw.split(/[。！？；;\n]/u)){
        for (const m of sentence.matchAll(/(?:从|由)?(\d{1,12}(?:\.\d+)?)((?:万|亿)?(?:毫秒|分钟|小时|秒|天|日|元|人|台|次|笔|个|件|条|户|单|%))?(下降|降低|降|缩短|减少|减小|压缩|缩减|回落|下调|下滑|减|增加|增长|提高|提升|延长|上涨|上调|上升|升|增|变动|变化|变|调整)?(?:至|到|为)(\d{1,12}(?:\.\d+)?)((?:万|亿)?(?:毫秒|分钟|小时|秒|天|日|元|人|台|次|笔|个|件|条|户|单|%))?[,、]?(?:较(?:原来|此前|基期)|相对|同比|环比|整体|共计|累计)?(降幅|增幅|涨幅|降了|下降|减少|增长|降低|提高|上升|上涨|增加|提升|缩短|缩减|延长|下滑|回落|节省)(?:为|达|约|了|约为|达到)?(\d{1,6}(?:\.\d+)?)(%|个百分点)/gu)){
            const [, a, u, verb, b, v, description, claim, format] = m;
            if (!verb && !u && !v) continue;
            const duration = {
                '毫秒': .001,
                '秒': 1,
                '分钟': 60,
                '小时': 3600,
                '天': 86400,
                '日': 86400
            };
            let baseline = Number(a), current = Number(b);
            if (u && v && u !== v) {
                if (duration[u] && duration[v]) {
                    baseline *= duration[u];
                    current *= duration[v];
                } else {
                    warnings.add('单位不同，未复算“' + m[0] + '”，请先统一单位。');
                    continue;
                }
            }
            const up = current > baseline;
            const rising = (word)=>/增|涨|升|提高|上调|延长/u.test(word);
            if (current !== baseline && (up !== rising(description) || verb && !/变|调整/u.test(verb) && up !== rising(verb))) {
                warnings.add('方向矛盾，“' + m[0] + '”按所列数值应为' + (up ? '上升' : '下降') + '。请核对原始口径。');
            }
            if (format === '个百分点') {
                if (u !== '%' && v !== '%') {
                    warnings.add('单位不同，未复算“' + m[0] + '”，请核对是否使用百分比基数。');
                    continue;
                }
                const delta = Math.abs(current - baseline);
                if (Math.abs(Number(claim) - delta) > .5 * 10 ** -(claim.split('.')[1]?.length ?? 0) + 1e-8) warnings.add('原文“' + m[0] + '”的百分点变化复算为 ' + Number(delta.toFixed(4)) + ' 个百分点。');
            } else if (u && v && u !== v) {
                const ratio = baseline ? Math.abs(current - baseline) / baseline * 100 : null;
                if (ratio === null) warnings.add('分母或基期为零，不能据此计算百分比。');
                else if (Math.abs(Number(claim) - ratio) > .5 * 10 ** -(claim.split('.')[1]?.length ?? 0) + 1e-8) warnings.add('原文“' + m[0] + '”统一换算为秒后复算为 ' + Number(ratio.toFixed(4)) + '%。');
            } else check(a, b, claim, true);
        }
        for (const m of sentence.matchAll(/(?:抽查|抽取|样本|累计|共计|共|总计|合计|总数|检查|受理|核对)(?:为|有|了)?(\d{1,12})(笔|条|件|单|个|人|次|户|台)[^0-9,]{0,10}[,、]?(?:其中|发现|有|含|共|发生|出现|计|检测到|确认|成功|失败|异常|重复|通过){0,3}(\d{1,12})\2[^0-9%]{0,18}?(?:占比|比例|率|占)(?:为|达|约|是|比)?(\d{1,6}(?:\.\d+)?)%/gu))check(m[1], m[3], m[4]);
        for (const m of sentence.matchAll(/(?:^|[^\d.])(\d{1,12}(?:\.\d+)?)[/÷](\d{1,12}(?:\.\d+)?)(?:=|为|约为)(\d{1,6}(?:\.\d+)?)%/gu))check(m[2], m[1], m[3]);
    }
    return [
        ...warnings
    ].slice(0, 5);
}
