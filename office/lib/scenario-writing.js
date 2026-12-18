const field = (key, label, maxLength = 150)=>({
        key,
        label,
        maxLength
    });
const schedule = [
    '阶段与时点',
    '目标客户及触达渠道',
    '责任角色与发布动作',
    '完成标志'
];
const launchSections = [
    {
        title: '上市节奏与客户安排',
        fields: Array.from({
            length: 4
        }, (_, i)=>schedule.map((name, j)=>field('launch_schedule_r' + (i + 1) + 'c' + (j + 1), '第' + (i + 1) + '行 · ' + name, [
                    24,
                    42,
                    48,
                    48
                ][j]))).flat()
    },
    {
        title: '客户触达、销售与服务安排',
        fields: [
            field('launch_channels', '客户获知与申请开通'),
            field('launch_sales', '销售演示与交付培训'),
            field('launch_support', '服务响应与故障升级'),
            field('launch_metrics', '使用成效与发布后复盘')
        ]
    },
    {
        title: '订购方式与费用管理',
        fields: [
            field('launch_offer', '订购和授权方式'),
            field('launch_costs', '成本测算与试用记录'),
            field('launch_order', '额度、续订与客户告知')
        ]
    }
];
export function additionalSections(id) {
    return id === 'product-launch-plan' ? structuredClone(launchSections) : [];
}
const narratives = {
    'rd-acceptance': [
        'overview',
        'prereview',
        'requirements',
        'completion',
        'research',
        'tests',
        'uplift',
        'capabilities',
        'outsourced',
        'outcomes',
        'proof',
        'handover',
        'capex',
        'review',
        'decision'
    ],
    'product-progress-roadmap': [
        'background',
        'current',
        'value',
        'roadmap',
        'delivery'
    ]
};
export function discussionOrder(id, slides) {
    const order = narratives[id];
    if (!order) return slides;
    const index = (s)=>order.indexOf(s.fields[0]?.key.split('_')[0]);
    const ranked = slides.filter((s)=>index(s) >= 0).sort((a, b)=>index(a) - index(b));
    let next = 0;
    return slides.map((s)=>index(s) < 0 ? s : ranked[next++]);
}
export function discussionSections(id, slides, values) {
    if (id !== 'product-launch-plan') return discussionOrder(id, slides);
    const extra = additionalSections(id);
    const populated = (f)=>values.has(f.key);
    const selected = extra.slice(0, 2).filter((x)=>x.fields.some(populated));
    const offer = extra[2].fields.filter(populated);
    if (!selected.length && !offer.length) return slides;
    const anchor = slides.findIndex((s)=>s.fields.some((f)=>f.key === 'deployment_mode'));
    if (anchor < 0) throw new Error('发布模板缺少部署章节，请核对目录版本。');
    return [
        ...slides.slice(0, anchor),
        ...selected,
        ...slides.slice(anchor)
    ].map((s)=>{
        if (!offer.length || !s.fields.some((f)=>f.key === 'pricing_summary')) return s;
        return {
            ...s,
            title: extra[2].title,
            fields: [
                ...s.fields.slice(0, 1),
                ...offer,
                ...s.fields.slice(1)
            ]
        };
    });
}
export function openingReview(id, lead, slots, headings) {
    const notes = [];
    const first = slots.slice(1).flatMap((s)=>Object.entries(s)).find(([, v])=>v.trim());
    const title = lead?.title || first && headings?.[first[0]] || '';
    const opening = [
        title,
        lead?.body ?? (!lead && first ? first[1] : '')
    ].join(' ').trim();
    if (/^(?:本次|目前|当前|现阶段|首批|首版|建议|产品)?(?:尚不具备|不具备|暂缓发布|建议暂缓|暂不发布|只覆盖|仅覆盖|复评后|暂不放行|无法判断是否具备)|^(?:放行条件|试点退出条件|物料审核|评审结论|发布审批)(?:$|[，。 ：])/u.test(opening)) notes.push('开篇复核：先说明客户在什么场景使用产品、原来怎样做、前期进展和当前目标。范围限制、退出条件与发布决议移至对应章节。仅要求判断时保留直接答复。');
    if (id === 'rd-acceptance' || id === 'product-progress-roadmap') {
        const words = [
            title,
            lead?.body,
            first?.[1]
        ].filter(Boolean).join(' ');
        const f = Object.assign({}, ...slots);
        if (/^(?:验收结论|验收对象与当前判断|方案已成稿|本次不具备|暂不具备|不可验收|不予验收|尚无测试记录|方案讨论稿已形成|待决策事项|前置决议)/u.test(words)) notes.push('首次汇报先说明项目用途、客户原有做法及影响，把已有工作、实际变化和当前阶段放到这个场景中说明。');
        if (id === 'rd-acceptance') {
            if (!lead?.body && !f.overview_facts && first && !first[0].startsWith('decision_')) notes.push('用 overview_facts 交代项目由来、具体业务和立项目标，测试结论对应到原任务。');
            const ids = Object.entries(f).filter(([k, v])=>/^completion_tasks_r\d+c3$/u.test(k) && /^(?:TC|UAT|CASE)[\dA-Z_–—、，,至\s./-]+$/iu.test(v.trim()));
            if (ids.length) notes.push(ids.slice(0, 4).map(([key])=>key).join('、') + ' 的验收标准只有编号。描述执行操作后能观察到的结果，再列用例编号。');
        } else {
            if (!lead?.body && !f.background_conclusion && !f.background_needs && first) notes.push('从客户任务解释工作来由，再用本期实际变化说明谁能使用、能办到哪一步。');
            if ((f.roadmap_position || f.delivery_summary) && !f.current_capability && !f.current_availability && !lead?.body) notes.push('请用同一项业务分开说明本期新增成果、现有可用范围及下阶段安排。');
        }
    }
    if (id === 'product-launch-plan') {
        const fields = Object.assign({}, ...slots);
        const text = Object.values(fields).join(' ');
        if (!fields.function_scenes && !fields.review_portfolio && !lead?.body) notes.push('发布方案缺少目标客户和业务场景。选一笔实际任务说明产品用途、价值和使用方式。');
        if (!/首发|上市节奏|分批|首批|首轮|灰度|扩大开放|逐步开放|试商用|试点期/u.test(text)) notes.push('请补充上市节奏。用 launch_schedule_r1c1 等字段说明准备、首发、扩大和复盘各阶段的对象、渠道、动作及时间依据。');
        if (!/销售|客户经理|客服|服务台|渠道|用户培训|售后/u.test(text)) notes.push('请补充客户如何获知、开通及获得服务，可用 launch_channels、launch_sales、launch_support 和 launch_metrics。');
    }
    return notes;
}
