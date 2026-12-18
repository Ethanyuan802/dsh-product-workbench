import { additionalSections, discussionSections, discussionOrder } from './scenario-writing.js';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BUILT_IN_PRESENTATION_TEMPLATE } from './presentation-template.js';
import { OfficeError } from './runtime.js';
const defaultTemplate = {
    id: 'pm-report-v1',
    name: '联通数科通用工作汇报'
};
export async function loadPresentationCatalog(assetRoot, maxFileBytes) {
    const directory = join(assetRoot, 'presentation-templates');
    const data = JSON.parse(await readFile(join(directory, 'catalog.json'), 'utf8'));
    const templates = new Map();
    for (const template of data.templates){
        if (data.version !== 1 || templates.has(template.id) || !/^[a-z][a-z0-9-]*\.pptx$/u.test(template.asset)) {
            throw new OfficeError('OFFICE_CONFIG', '工作台 PPT 模板目录配置无效。');
        }
        const fields = template.slides.flatMap((slide)=>slide.fields);
        if (new Set(fields.map((field)=>field.key)).size !== fields.length || fields.some((field)=>!/^[a-z][a-z0-9_-]*$/u.test(field.key) || !Number.isSafeInteger(field.maxLength) || field.maxLength < 1)) {
            throw new OfficeError('OFFICE_CONFIG', '工作台 PPT 模板字段配置无效。');
        }
        templates.set(template.id, template);
    }
    function get(id) {
        const template = templates.get(id);
        if (!template) throw new OfficeError('OFFICE_ARGUMENT', '未找到该场景模板。请先查看 PPT 模板目录。');
        return template;
    }
    return {
        fieldLimits (id) {
            return Object.fromEntries([
                ...get(id).slides,
                ...additionalSections(id)
            ].flatMap((s)=>s.fields.map((f)=>[
                        f.key,
                        f.maxLength
                    ])));
        },
        list (id) {
            if (id === defaultTemplate.id) return {
                ...defaultTemplate,
                tool: 'office_create_presentation',
                maxSlides: 20,
                ...BUILT_IN_PRESENTATION_TEMPLATE
            };
            if (id !== undefined) {
                const { asset: _asset, ...detail } = get(id);
                return {
                    ...detail,
                    discussionGuide: {
                        ...[
                            'rd-acceptance',
                            'product-progress-roadmap'
                        ].includes(id) ? {
                            sectionOrder: discussionOrder(id, detail.slides).filter((s)=>s.fields.length).map((s)=>s.title),
                            orderNote: '按此顺序组织讨论稿，只生成已填内容。完整模板仍按 slides 原序。'
                        } : {},
                        ...additionalSections(id).length ? {
                            additionalSections: additionalSections(id),
                            usage: '以下扩展章节仅在 discussion 模式按需填入 fields。完整模板 full 仍只用 slides 的字段。'
                        } : {},
                        lead: '仅讨论稿可传 lead。先交代业务对象、来由与影响，再说明具体工作及判断。标题最多28字。table 用 body 写背景（90字以内），note 写业务结论（100字以内）。layout 按需选 matrix 规则、comparison 对照、timeline 时序、ledger 定量明细或 evidence 左表右侧判断。key-message 的 body 最多120字，bullets 最多3条、每条42字。图表的 insights 每条最多36字。',
                        structure: '同一主题的正文写清现状、机制和影响。_r数字c数字 是原生表格的行号、列号，同一条记录横向填写，自动成表。headings 使用每个主题首个已填写字段作键，标题概括整页。不要给每个格子另起标题。'
                    },
                    tool: 'office_create_template_presentation'
                };
            }
            return {
                defaultTemplate,
                templates: [
                    ...templates.values()
                ].map(({ id, name, description, aliases, slides })=>({
                        id,
                        name,
                        description,
                        aliases,
                        slideCount: slides.length,
                        sections: slides.map((slide)=>slide.title)
                    }))
            };
        },
        async prepare (id, raw, mode = 'full') {
            if (mode !== 'full' && mode !== 'discussion') throw new OfficeError('OFFICE_ARGUMENT', '请选择 full 完整模板或 discussion 讨论稿。');
            const template = get(id);
            if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
                throw new OfficeError('OFFICE_ARGUMENT', 'fields 必须是以模板字段名为键的对象。');
            }
            const values = new Map(Object.entries(raw));
            const slides = mode === 'discussion' ? discussionSections(id, template.slides, values) : template.slides;
            const slots = slides.map((slide)=>Object.fromEntries(slide.fields.map((field)=>{
                    const value = values.get(field.key);
                    values.delete(field.key);
                    const text = typeof value === 'string' ? value.replace(/\r\n?/gu, '\n').trim() : '';
                    if (value !== undefined && typeof value !== 'string' || field.required && !text || Array.from(text).length > field.maxLength || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u.test(text)) {
                        throw new OfficeError('OFFICE_ARGUMENT', `请填写有效的「${field.label}」（${field.key}，最多 ${field.maxLength} 字）。`);
                    }
                    const lines = text.split('\n');
                    const rows = field.maxLength <= 40 ? 1 : Math.min(6, Math.ceil(field.maxLength / 36));
                    if (lines.length > rows) throw new OfficeError('OFFICE_ARGUMENT', '「' + field.label + '」最多' + rows + '行，请合并换行或拆分到其他页面。');
                    return [
                        field.key,
                        text
                    ];
                })));
            if (values.size) throw new OfficeError('OFFICE_ARGUMENT', 'fields 包含目录中未定义的字段。');
            const buffer = await readFile(join(directory, template.asset));
            if (buffer.length > maxFileBytes) throw new OfficeError('OFFICE_INPUT_LIMIT', 'PPT 模板超过文件大小限制。');
            const sections = slides.map(({ title, fields }, i)=>({
                    title,
                    fields: fields.map(({ key, label })=>({
                            key,
                            label
                        })),
                    missing: fields.filter((f)=>!f.key.startsWith('launch_') || Object.hasOwn(raw, f.key)).filter(({ key })=>!slots[i][key] || /^(?:待确认|待补充|待核验|暂无资料|待定|待提供|未提供|未知|暂无|待完善|待填(?:写)?|待补|待核实|待定中|待明确|不详|[Tt][Bb][Dd]|[Nn]\/[Aa]|[-—…]+)[。.]?$/u.test(slots[i][key])).map((f)=>f.key)
                }));
            for (const [i, section] of sections.entries())for (const key of section.missing)slots[i][key] = '';
            if (!slots[0].title) throw new OfficeError('OFFICE_ARGUMENT', '请提供实际项目或产品名称。');
            if (mode === 'discussion' && !slots.slice(1).some((page)=>Object.values(page).some(Boolean))) throw new OfficeError('OFFICE_ARGUMENT', '请至少提供一项正文依据或需讨论的事项。');
            return {
                templateId: id,
                sections,
                presentationMode: mode,
                templateName: template.name,
                templateBase64: buffer.toString('base64'),
                slots
            };
        }
    };
}
