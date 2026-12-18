const quoted = /^(?:(?:需求原话|客户原话|访谈原文|原文摘录|用户原话|引文)[：:\s]|“[^”]+”$|「[^」]+」$)/u;
const aside = /(?:待|需|尚未|尚待|未能|有待|缺少|无法|建议)(?:补充|进一步|重新|另行)?取证|^取证(?:情况|说明|要求|口径|[：:]|$)|(?:尚未|未经)(?:独立|正式|实际|充分|第三方)?验证(?!的|前|不得|禁止|不能|不予|不可|无法|时|则)|(?:样机|样品|原型|演示)(?:并不代表|不代表|并非|不是|不等于)|(?:不能|不可|不得)据此(?:认定|推断|断言)|(?:原件|材料|附件)(?:没有|未)(?:给出|提供|说明|披露|载明)/u;
export const editorialAside = (text)=>!quoted.test(text) && aside.test(text);
export function changedTestScope(before, after) {
    const qualifiers = [
        '样机',
        '样品',
        '原型',
        '实验室',
        '测试环境',
        '模拟环境',
        '演示环境'
    ];
    if (!qualifiers.some((q)=>before.includes(q))) return false;
    if (qualifiers.some((q)=>before.includes(q) && !after.includes(q))) return true;
    const release = /(?:已(?:经|正式)?|实现|完成|进入)(?:规模化|正式|全面|批量)?(?:生产|投产|商用|量产|上线|交付|推广|验收)/u;
    return release.test(after) && !release.test(before);
}
const numerals = '零一二三四五六七八九十';
const number = (s)=>s === '两' ? 2 : numerals.includes(s) ? numerals.indexOf(s) : Number(s);
const claim = /(?<![第\d零一二三四五六七八九十百千万.])([一二两三四五六七八九十]|\d{1,2})(?:(?:个|大)?方面|个环节|个阶段|个方向|个问题|个步骤|个重点|个场景|项(?:重点)?(?:工作|任务|举措|措施|安排|进展|成果|问题|改进|能力|变化|建议|要求)|条(?:措施|建议|举措|主线)|类(?:问题|情况|场景|客户|需求)|项(?=如下|[：:\n]|$))/u;
const partial = /(?:例如|举例|示例|包括但不限于|选取其中|其中|部分列举|仅列|节选|摘录|主要列出|续表|接上页|下页|续页|待续|等[。；，]|至少|不超过|最多|不少于)/u;
function countWarning(statement, details, rowCount) {
    const text = [
        statement,
        ...details
    ].join('\n').normalize('NFKC');
    if (partial.test(text)) return;
    const m = claim.exec(statement.normalize('NFKC'));
    if (!m) return;
    const expected = number(m[1]);
    const markers = [
        ...text.matchAll(/(?:^|[\n。；;，,:、])\s*(?:([一二三四五六七八九十])是|\(([一二三四五六七八九十]|\d{1,2})\)|([一二三四五六七八九十]|\d{1,2})[、.](?!\d))/gu)
    ].map((v)=>number(v[1] ?? v[2] ?? v[3]));
    if (markers.length >= 2 && markers[0] === 1 && markers.some((n, i)=>n !== i + 1)) return '总分数量需核对。分项序号有跳号或重复，请按同一层级核实。';
    const actual = markers.length >= 2 && markers[0] === 1 ? markers.length : details.length || rowCount;
    if (actual && expected !== actual) return '总分数量需核对。总述为' + expected + '，本处列出' + actual + '项。核实是否同一层级，依原件补齐遗漏或调整总述，节选时写清范围。';
}
export function reportStructure(lines, { textOnly = false } = {}) {
    const notes = new Set();
    const groups = new Map();
    const warn = (where, advice)=>{
        if (notes.size < 8) notes.add('汇报结构提醒｜' + where + ' ' + advice);
    };
    for (const { field, text } of lines){
        if (quoted.test(text)) continue;
        const key = field.replace(/\[(\d+)\]/gu, '.$1').replace(/^deck\./u, '');
        const slide = /^(slides\.(\d+)|lead|flow)\.(.+)$/u.exec(key);
        const where = slide?.[2] ? '第' + (Number(slide[2]) + 1) + '页' : slide?.[1] ?? field;
        if (editorialAside(text)) warn(where, '核对审核旁白。取证说明和编稿疑问放入回执，正文说明实际验证的对象、范围与影响，保留业务限制、真实失败和风险。');
        if (textOnly) continue;
        if (!slide) {
            const issue = countWarning(text, [], 0);
            if (issue) warn(where, issue);
            continue;
        }
        const page = groups.get(where) ?? [];
        page.push({
            field: slide[3],
            text
        });
        groups.set(where, page);
    }
    for (const [where, page] of groups){
        const read = (key)=>page.find((l)=>l.field === key)?.text ?? '';
        const body = read('body'), title = read('title'), note = read('note');
        const bullets = page.filter((l)=>/^bullets\.\d+$/u.test(l.field)).map((l)=>l.text);
        const rows = page.filter((l)=>/^rows\.\d+\.0$/u.test(l.field) && !/^合计|^总计|^小计/u.test(l.text));
        const steps = page.filter((l)=>/^steps\.\d+\.actor$/u.test(l.field));
        const issue = countWarning(title + '\n' + body, bullets, rows.length || steps.length);
        if (issue) warn(where, issue);
        if (rows.length && !note && !body && title.length < 15) warn(where, '仅有表格和短标题。请核对是否已交代业务背景和判断，用 body 引出问题，用 note 说明结果的用途和影响。');
        if (steps.length && !body && title.length < 15) warn(where, '流程页请说明交接解决的具体问题和业务价值，例外处理仍写在 exception。');
        const minimal = !rows.length && !steps.length && !page.some((l)=>/^(?:insights|options|items|nextSteps)\./u.test(l.field)) && (body || bullets.length) && body.length + bullets.join('').length < 42;
        if (minimal && (bullets.length || body.split(/[。！？；]/u).filter(Boolean).length < 2) && bullets.length <= 3 && bullets.every((s)=>s.length < 18)) warn(where, '要点较少，请核对能否据此说明判断、原因和业务价值。补入原件中的具体依据，或与相邻同主题页合并，避免按编号凑三行。');
    }
    return [
        ...notes
    ];
}
