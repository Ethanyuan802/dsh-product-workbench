const units = {
    元: 1,
    万元: 1e4,
    亿元: 1e8
};
const money = /(\d+(?:\.\d+)?)(亿元|万元|元)/gu;
const change = /同比(?:大幅|小幅|较上年)?(增长|增幅|上升|提升|增加|上涨|提高|下降|下滑|减少|降低|下跌|降幅|下调|[+-])?(?:为|达)?([+-]?\d+(?:\.\d+)?)%(?!个?百分点)/u;
const overall = /总收入|总营收|收入总额|营收总额|收入合计|营收合计|整体收入|整体营收|合并收入|合并营收|收入总计|营收总计|总营业收入|合计收入|合计营收|收入共计/u;
const breakdown = /其中|拆分|分项|分业务|分板块|按(?:业务|产品|渠道|区域|地区|类型).{0,8}(?:分|看)/u;
const unrelated = /利润|回款|销售额|采购额|补贴|成本|支出|费用|毛利|订单额|合同额|美元|港元|欧元|日元|外币|抵销|抵消|不可比|不同口径|口径调整|调整口径|重述|汇率|环比|不含税|含税|预计|预测|上年同期|去年同期|上一年|上期|净额法|总额法|预算|计划|目标|约为|近\d|约\d|超过\d/u;
const span = /(?:(\d{1,2})[-至到~])?\d{1,2}月|上半年|下半年|全年|第?[一二三四1234]季度|Q[1-4]/iu;
const err = (s)=>.5 * 10 ** -(s.split('.')[1]?.length ?? 0);
function readRow(s) {
    const amounts = [
        ...s.matchAll(money)
    ], m = amounts[0], y = s.match(change);
    if (amounts.length !== 1 || !m || !y || m.index > y.index || unrelated.test(s) || s.split('同比').length !== 2) return;
    if (!/^[,:(、]*$/u.test(s.slice(m.index + m[0].length, y.index))) return;
    const token = y[1] ?? '', value = y[2];
    if (token && /^[+-]/u.test(value)) return;
    const rate = Number(value) * (/下降|下滑|减少|降低|下跌|降幅|下调|^-$/.test(token) ? -1 : 1);
    const scale = units[m[2]], amount = Number(m[1]) * scale;
    const dr = err(value), da = err(m[1]) * scale;
    if (!(amount > da && Number.isFinite(amount) && rate - dr > -100 && rate < 10000)) return;
    const prefix = s.slice(0, m.index);
    if (/[+\-~至到]\s*$/u.test(prefix) || /\d[.,]$/u.test(prefix)) return;
    const year = prefix.match(/(\d{2,4})年/u)?.[1]?.slice(-2);
    const period = prefix.match(span)?.[0]?.replace(/[至到~]/gu, '-');
    const label = prefix.replace(/^\d+[.、]/u, '').replace(/\d{2,4}年/u, '').replace(span, '').replace(/其中|实现|收入|营收|同比|合计|共计|达到|达|为|人民币|[,:、()]/gu, '');
    return {
        amount,
        da,
        rate,
        dr,
        year,
        period,
        label
    };
}
function compare(total, parts) {
    if (parts.length < 2 || parts.length > 16 || parts.some((p)=>!p.label || p.amount >= total.amount)) return;
    if (new Set(parts.map((p)=>p.label)).size !== parts.length) return;
    for (const key of [
        'year',
        'period'
    ]){
        if (new Set([
            total,
            ...parts
        ].map((p)=>p[key]).filter(Boolean)).size > 1) return;
        if (!total[key] && parts.some((p)=>p[key]) && parts.some((p)=>!p[key])) return;
    }
    const sum = parts.reduce((s, p)=>s + p.amount, 0);
    const allowance = parts.reduce((s, p)=>s + p.da, total.da);
    if (Math.abs(total.amount - sum) > Math.min(allowance, total.amount * .005) + 1e-6) return;
    const prior = (direction)=>parts.reduce((s, p)=>s + (p.amount + direction * p.da) / (1 + (p.rate - direction * p.dr) / 100), 0);
    const low = 100 * (Math.max(total.amount - total.da, sum - (allowance - total.da)) / prior(1) - 1);
    const high = 100 * (Math.min(total.amount + total.da, sum + (allowance - total.da)) / prior(-1) - 1);
    const implied = 100 * (sum / prior(0) - 1);
    if (!Number.isFinite(implied) || Math.abs(implied - total.rate) < 1 || !(low > total.rate + total.dr + .1 || high < total.rate - total.dr - .1)) return;
    return '收入分项金额与合计接近，按' + parts.length + '项同比倒推总体约为' + implied.toFixed(1) + '%，与原列' + total.rate + '%有差异。请复核同比基数及合并范围，核实前保留原数。';
}
export function growthChecks(evidence) {
    const hints = new Set();
    let budget = 24000;
    for (const doc of evidence.slice(0, 4)){
        const text = doc.content.slice(0, budget).normalize('NFKC').replace(/^[ \t]*\[[^\]\n]{1,120}\]/gmu, '').replace(/[ \t\u00a0]/gu, '').replace(/[‑–—−‐]/gu, '-').replace(/(?<=\d),(?=\d{3}(?!\d))/gu, '');
        budget -= Math.min(doc.content.length, budget);
        const lines = text.replace(/(?<=%),(?=(?:其中|[^,。;\n\r]{1,30}\d(?:亿元|万元|元)))/gu, ';').split(/[。;\n\r！？!?]/u).filter(Boolean);
        for(let i = 0; i < lines.length; i++){
            const header = lines[i];
            if (header.length > 350 || !/(?:收入|营收)/u.test(header)) continue;
            const total = readRow(header);
            if (!total || !overall.test(header) && !breakdown.test(lines[i + 1] ?? '')) continue;
            const parts = [];
            let ambiguous = false;
            for(let j = i + 1; j < lines.length && j <= i + 20; j++){
                const line = lines[j];
                if (overall.test(line)) break;
                if (line.length > 350) {
                    ambiguous = true;
                    break;
                }
                if (!/同比|\d(?:亿元|万元|元)/u.test(line)) {
                    if (!parts.length && line.length < 48 && breakdown.test(line) && !unrelated.test(line)) continue;
                    break;
                }
                const part = readRow(line);
                if (!part) {
                    ambiguous = true;
                    break;
                }
                parts.push(part);
            }
            if (ambiguous) continue;
            const hint = compare(total, parts);
            if (hint) hints.add(hint);
            if (hints.size === 3) return [
                ...hints
            ];
        }
        if (!budget) break;
    }
    return [
        ...hints
    ];
}
