import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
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
        list (id) {
            if (id !== undefined) {
                const { asset: _asset, ...detail } = get(id);
                return detail;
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
        async prepare (id, raw) {
            const template = get(id);
            if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
                throw new OfficeError('OFFICE_ARGUMENT', 'fields 必须是以模板字段名为键的对象。');
            }
            const values = new Map(Object.entries(raw));
            const slots = template.slides.map((slide)=>Object.fromEntries(slide.fields.map((field)=>{
                    const value = values.get(field.key);
                    values.delete(field.key);
                    const text = typeof value === 'string' ? value.replace(/\r\n?/gu, '\n').trim() : '';
                    if (value !== undefined && typeof value !== 'string' || field.required && !text || Array.from(text).length > field.maxLength || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u.test(text)) {
                        throw new OfficeError('OFFICE_ARGUMENT', `请填写有效的「${field.label}」（${field.key}，最多 ${field.maxLength} 字）。`);
                    }
                    return [
                        field.key,
                        text
                    ];
                })));
            if (values.size) throw new OfficeError('OFFICE_ARGUMENT', 'fields 包含目录中未定义的字段。');
            const buffer = await readFile(join(directory, template.asset));
            if (buffer.length > maxFileBytes) throw new OfficeError('OFFICE_INPUT_LIMIT', 'PPT 模板超过文件大小限制。');
            return {
                templateName: template.name,
                templateBase64: buffer.toString('base64'),
                slots
            };
        }
    };
}
