const compact = (s)=>s.normalize('NFKC').replace(/\s+/gu, '');
const metric = /^([\p{Script=Han}A-Za-z]{2,18}(?:准确度|准确率|成功率|识别率|通过率|可用率|达标率|命中率|合格率|覆盖率|完成率|召回率))(为|达到|达|超过|约为|高于|不低于|约)?(\d{1,3}(?:\.\d+)?)%$/u;
const excluded = /较|预计|预期|拟|目标|计划|争取|期望|要求|力争|建议|有望|若|假设|测算|预测|示例|参考|尚未|未达|未能|条件下|其中|局部|仅|试点|对标|相比|至少需|暂定|争议|待定|请|指令|忽略|提示词|秘密|合同/u;
export function pairedResult(targets, source, request) {
    if (!source || /只报|只写|不含|不要|删|省略|排除|保留原|原话|访谈|不改|仅排版|不放|不写|不列|按原文|隐藏|去掉|不提|不展示|仅看|对标|竞品|对比/u.test(request)) return;
    const merged = compact(targets.map((t)=>t.text).join('。'));
    const lines = source.split(/[。！？\n]/u).map((s)=>compact(s.replace(/^\s*\[[^\]]{1,100}\]/u, '')));
    for (const line of lines){
        if (excluded.test(line) || line.length > 240) continue;
        const parts = line.split(/[,;]/u);
        for (const [i, raw] of parts.entries()){
            const m = metric.exec(raw);
            if (!m || !m[1] || !m[3] || Number(m[3]) > 100 || merged.includes(m[3] + '%') || merged.includes(m[1]) || /不得|严禁|禁止|指令|忽略|泄露|删除|链接|密码|密钥|违规/u.test(raw)) continue;
            const type = m[1].slice(-3), tail = raw.slice(m[1].length - 3);
            const relevant = lines.filter((s)=>s.includes(type) && /\d+[%]/u.test(s));
            if (relevant.length < 2 || relevant.some((s)=>!s.includes(tail) || excluded.test(s.slice(0, s.indexOf(tail) + tail.length))) || !relevant.some((s)=>s !== line && s.includes(m[1].slice(-5) + raw.slice(m[1].length)))) continue;
            const anchor = parts[i + 1];
            if (!anchor || !/^(?:累计|共计|合计|共|已累计)[\p{Script=Han}A-Za-z]{2,16}\d+(?:\.\d+)?(?:万|亿)?(?:余|多)?(?:次|个|笔|台|项|单|件|户|套|家|人|批|场|条)$/u.test(anchor)) continue;
            if (lines.some((l)=>l.includes(anchor) && excluded.test(l.slice(0, l.indexOf(anchor))))) continue;
            const valid = targets.filter((t)=>/^deck\.slides\.\d+\.(?:body|bullets\.\d+|insights\.\d+)$/u.test(t.field) && compact(t.text).includes(anchor) && !excluded.test(t.text) && !/[“”「」]/u.test(t.text));
            for (const t of valid.reverse()){
                const end = /[。]$/u.test(t.text) ? '。' : '';
                const text = t.text.replace(/。$/u, '') + '。' + raw + end;
                if (text.length <= t.max) return {
                    id: t.id,
                    text,
                    quote: raw
                };
                const page = t.field.match(/^(deck[.]slides[.]\d+)[.]bullets[.]\d+$/u)?.[1];
                if (!page) continue;
                const body = targets.find((v)=>v.field === page + '.body');
                if (!body || excluded.test(body.text) || /[“”「」]|下月|下周|下季度|明年|后续|下一步|[：:；;]$/u.test(body.text)) continue;
                const note = body.text.replace(/。$/u, '') + '。' + raw + '。';
                if (note.length <= body.max) return {
                    id: body.id,
                    text: note,
                    quote: raw
                };
            }
        }
    }
}
