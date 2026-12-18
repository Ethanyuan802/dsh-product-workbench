const individual = /人员|员工|同事|同仁|骨干|负责人|管理者|项目经理|工作人员|工程师|主责人|研发人员|开发者|专家|成员|经理|总监|其本人|个人|岗位|人选|候选人/u;
const circumstance = /身体(?:状况|问题|不适|原因|情况|健康)|健康(?:状况|情况|问题|原因)|伤病|病假|因病|患病|生病|休养|休病假|因伤|就医|住院(?:治疗|休养)|接受手术|病休|家庭变故|家庭原因|私人原因/u;
const impact = /交接|离岗|工作受阻|进度|延[误迟期]|推迟|影响工作|暂停工作|休假|离职|请假|调岗|工作调整|更换人员/u;
export function personalCause(text) {
    return text.normalize('NFKC').replace(/[\p{Cf}\s]/gu, '').split(/[。；！？]/u).some((s)=>{
        if (!circumstance.test(s)) return false;
        if (/健康(?:状况|情况)(?:监测|分析|评估|统计|调查|管理)|健康管理|医疗行业|匿名统计|汇总统计/u.test(s) && !impact.test(s)) return false;
        return individual.test(s) || impact.test(s) || /因病|生病|病休|因身体原因|因健康原因|休病假/u.test(s);
    });
}
export function omitPersonalCauses(text) {
    return text.split(/([。；！？\n])/u).map((t)=>personalCause(t) ? '〔已略去涉及个人的原因，不作引用〕' : t).join('');
}
export function privateReportText(data) {
    if (typeof data === 'string') return personalCause(data);
    if (!data || typeof data !== 'object') return false;
    if (Array.isArray(data)) {
        if (data.every((s)=>typeof s === 'string') && personalCause(data.join('，'))) return true;
        return data.some(privateReportText);
    }
    return Object.entries(data).some(([key, value])=>![
            'sourceFiles',
            'path',
            'image',
            'formula',
            'type',
            'themeId',
            'templateId'
        ].includes(key) && privateReportText(value));
}
