import { z } from 'zod';
import { OfficeError } from './runtime.js';
const label = z.string().trim().min(1).max(100).refine((s)=>!/^(?:待定|未知|待确认|—|-|TBD|N\/A)$/iu.test(s));
const days = z.number().min(0).max(1e9).nullish();
const bucket = {
    owner: label,
    period: label
};
const input = z.strictObject({
    kind: z.literal('capacity'),
    capacities: z.array(z.strictObject({
        ...bucket,
        available: days
    })).max(200).default([]),
    items: z.array(z.strictObject({
        ...bucket,
        id: label,
        days,
        status: z.enum([
            'committed',
            'candidate',
            'new'
        ]),
        dependsOn: z.array(label).max(200).default([]),
        decisionBy: z.iso.date().nullish()
    })).min(1).max(200)
});
const key = ({ owner, period })=>JSON.stringify([
        owner,
        period
    ]);
const round = (n)=>Number(n.toFixed(10));
const fail = (field, message)=>{
    throw new OfficeError('OFFICE_ARGUMENT', 'spec.' + field + ' ' + message);
};
function graph(items) {
    const byId = new Map(items.map((i)=>[
            i.id,
            i
        ]));
    if (byId.size !== items.length) fail('items[].id', '请填写全表唯一编号。');
    const next = new Map(items.map((i)=>[
            i.id,
            []
        ]));
    const missing = [], pending = [];
    const cycles = [], path = [], done = new Set();
    function visit(i) {
        if (done.has(i.id)) return;
        const from = path.indexOf(i.id);
        if (from >= 0) {
            cycles.push([
                ...path.slice(from),
                i.id
            ]);
            return;
        }
        path.push(i.id);
        for (const id of i.dependsOn){
            const parent = byId.get(id);
            if (!parent) {
                missing.push({
                    id: i.id,
                    requires: id
                });
                continue;
            }
            next.get(id).push(i.id);
            if (i.status !== 'candidate' && parent.status === 'candidate') pending.push({
                id: i.id,
                requires: id
            });
            visit(parent);
        }
        path.pop();
        done.add(i.id);
    }
    items.forEach(visit);
    function downstream(ids) {
        const seen = new Set(ids);
        for (const id of seen)for (const child of next.get(id) ?? [])seen.add(child);
        return [
            ...seen
        ];
    }
    const blocked = new Set(downstream([
        ...cycles.flat(),
        ...missing.map((m)=>m.id),
        ...pending.map((m)=>m.id)
    ]));
    return {
        downstream,
        blocked,
        byId,
        dependencies: {
            missing,
            pending,
            cycles,
            blocked: [
                ...blocked
            ],
            links: items.filter((i)=>i.dependsOn.length).map(({ id, dependsOn })=>({
                    id,
                    dependsOn
                }))
        }
    };
}
function sum(items, status) {
    let total = 0;
    for (const item of items)if (item.status === status) {
        if (item.days == null) return null;
        total += item.days;
    }
    return round(total);
}
function alternatives(items, gap, added, links) {
    const choices = items.filter((i)=>i.status !== 'candidate' && i.days > 0).map((i)=>({
            id: i.id,
            days: i.days,
            status: i.status,
            downstream: links.downstream([
                i.id
            ]).slice(1)
        }));
    const cost = (i)=>i.status === 'new' ? 1 : i.downstream.some((id)=>links.byId.get(id)?.status === 'new') ? 2 : 0;
    choices.sort((a, b)=>cost(a) - cost(b) || Math.max(0, gap - a.days) - Math.max(0, gap - b.days) || a.days - b.days);
    const move = choices[0];
    const cut = Math.min(gap, added);
    return [
        {
            action: '延后一项',
            ...move,
            remainingGap: round(Math.max(0, gap - move.days)),
            cost: move.status === 'new' ? '插单交付推迟，需核实后续周期容量及关联事项。' : '需重谈原承诺，复核下游交期及后续周期容量。'
        },
        {
            action: '缩减范围',
            ids: items.filter((i)=>i.status === 'new').map((i)=>i.id),
            days: cut,
            remainingGap: round(gap - cut),
            cost: cut ? '需确认插单可拆分，减少本期交付并重新约定验收范围。' : '没有可缩减的新增工作，需另行协商原承诺。'
        },
        {
            action: '申请支援',
            days: gap,
            cost: '至少需要等量有效人日，另核技能匹配、交接成本和支援方原排期。'
        }
    ];
}
export function reviewCapacity(spec) {
    const parsed = input.safeParse(spec);
    if (!parsed.success) {
        const issue = parsed.error.issues[0];
        fail(issue.path.join('.') || 'capacity', '请核对人员、周期、唯一编号、非负人日、状态、前置编号数组和决策日期。未知人日请省略。');
    }
    const { items, capacities } = parsed.data;
    const buckets = new Map();
    for (const c of capacities){
        if (buckets.has(key(c))) fail('capacities', '同一人员、同一周期只能填一次容量。');
        buckets.set(key(c), {
            ...c,
            available: c.available ?? null,
            items: []
        });
    }
    for (const item of items){
        item.dependsOn = [
            ...new Set(item.dependsOn)
        ];
        const k = key(item);
        if (!buckets.has(k)) buckets.set(k, {
            owner: item.owner,
            period: item.period,
            available: null,
            items: []
        });
        buckets.get(k).items.push(item);
    }
    const links = graph(items);
    const groups = [
        ...buckets.values()
    ].map(({ owner, period, available, items })=>{
        const committed = sum(items, 'committed'), candidate = sum(items, 'candidate'), added = sum(items, 'new');
        const baselineGap = available === null || committed === null ? null : round(Math.max(0, committed - available));
        const gap = available === null || committed === null || added === null ? null : round(Math.max(0, committed + added - available));
        const active = items.filter((i)=>i.status !== 'candidate');
        const affected = links.downstream(active.filter((i)=>gap !== 0 || links.blocked.has(i.id)).map((i)=>i.id));
        const dates = new Set([
            ...affected,
            ...active.filter((i)=>i.status === 'new').map((i)=>i.id)
        ]);
        const decisionBy = [
            ...dates
        ].flatMap((id)=>links.byId.get(id)?.decisionBy ?? []).sort()[0] ?? null;
        const gaps = [
            ...available === null ? [
                '缺少可用人日'
            ] : [],
            ...active.filter((i)=>i.days == null).map((i)=>i.id + ' 缺少工作量'),
            ...active.filter((i)=>links.blocked.has(i.id)).map((i)=>i.id + ' 前置依赖待解决')
        ];
        return {
            owner,
            period,
            available,
            committed,
            candidate,
            added,
            baselineGap,
            gap,
            affected,
            decisionBy,
            gaps,
            items: items.map(({ id, status, days, decisionBy })=>({
                    id,
                    status,
                    days: days ?? null,
                    decisionBy: decisionBy ?? null
                })),
            options: gap !== null && gap > 0 ? alternatives(items, gap, added, links) : []
        };
    });
    const warnings = [
        groups.some((g)=>g.gap === null) && '容量或工作量缺依据，相关缺口未知',
        groups.some((g)=>g.gap !== null && g.gap > 0) && '存在人日缺口，调整方案待确认',
        links.blocked.size > 0 && '存在循环、缺失或尚未承诺的前置事项，需复核依赖'
    ].filter(Boolean);
    return {
        groups,
        dependencies: links.dependencies,
        decision: warnings.join('。') || '所给人日未见超额，仍需核实任务顺序和交付日期',
        scope: '仅试排，未改原计划。各人员各周期独立计算已承诺加新增超出可用的人日，候选另列。受影响项含可能冲突的任务及下游，不表示确定延期。决策日取相关事项已给日期中最早者，空值待核。未校验日历和逐日工序，不能据此承诺交期。'
    };
}
