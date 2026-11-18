import { BUILT_IN_PRESENTATION_THEME_ID, getSlideManifest } from './presentation-template.js';
const SUPPORTED_SLIDE_TYPES = new Set([
    'table',
    'cover',
    'agenda',
    'key-message',
    'chart-with-insights',
    'closing'
]);
function isRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function readOptionalString(value, label) {
    if (value === undefined || value === null) {
        return undefined;
    }
    if (typeof value !== 'string') {
        throw new Error(`${label} 必须是文本`);
    }
    const trimmed = value.trim();
    return trimmed || undefined;
}
function readRequiredString(value, label) {
    const trimmed = readOptionalString(value, label);
    if (!trimmed) {
        throw new Error(`${label} required`);
    }
    return trimmed;
}
function assertMaxChars(value, label, maxChars) {
    if (value === undefined || maxChars === undefined) {
        return;
    }
    if (Array.from(value).length > maxChars) {
        throw new Error(`${label} 最多 ${maxChars} 个字符`);
    }
}
function readStringArray(value, label, options = {}) {
    if (value === undefined || value === null) {
        if (options.required) {
            throw new Error(`${label} required`);
        }
        return [];
    }
    if (!Array.isArray(value)) {
        throw new Error(`${label} 必须是数组`);
    }
    if (value.length === 0 && options.required) {
        throw new Error(`${label} required`);
    }
    if (options.maxItems !== undefined && value.length > options.maxItems) {
        throw new Error(`${label} 最多 ${options.maxItems} 项`);
    }
    return value.map((entry, index)=>{
        const text = readRequiredString(entry, `${label}[${index}]`);
        assertMaxChars(text, `${label}[${index}]`, options.maxChars);
        return text;
    });
}
function readChartSpec(value, label) {
    if (!isRecord(value)) {
        throw new Error(`${label} required`);
    }
    if (value.kind !== 'bar') {
        throw new Error(`${label}.kind 仅支持 bar`);
    }
    const manifest = getSlideManifest('chart-with-insights');
    const x = readStringArray(value.x, `${label}.x`, {
        required: true,
        maxItems: manifest.limits.chartMaxCategories,
        maxChars: 18
    });
    const rawSeries = value.series;
    if (!Array.isArray(rawSeries) || rawSeries.length === 0) {
        throw new Error(`${label}.series required`);
    }
    if (manifest.limits.chartMaxSeries !== undefined && rawSeries.length > manifest.limits.chartMaxSeries) {
        throw new Error(`${label}.series 最多 ${manifest.limits.chartMaxSeries} 项`);
    }
    const series = rawSeries.map((entry, index)=>{
        if (!isRecord(entry)) {
            throw new Error(`${label}.series[${index}] 必须是对象`);
        }
        const name = readRequiredString(entry.name, `${label}.series[${index}].name`);
        assertMaxChars(name, `${label}.series[${index}].name`, 18);
        const values = entry.values;
        if (!Array.isArray(values) || values.length !== x.length) {
            throw new Error(`${label}.series[${index}].values 数量必须等于 ${label}.x`);
        }
        return {
            name,
            values: values.map((raw, valueIndex)=>{
                if (typeof raw !== 'number' || !Number.isFinite(raw)) {
                    throw new Error(`${label}.series[${index}].values[${valueIndex}] 必须是数字`);
                }
                return raw;
            })
        };
    });
    return {
        kind: 'bar',
        x,
        series
    };
}
function normalizeSlide(raw, index) {
    const label = `slides[${index}]`;
    if (!isRecord(raw)) {
        throw new Error(`${label} 必须是对象`);
    }
    const type = readRequiredString(raw.type, `${label}.type`);
    if (!SUPPORTED_SLIDE_TYPES.has(type)) {
        throw new Error(`${label}.type 不支持: ${type}`);
    }
    const manifest = getSlideManifest(type);
    switch(type){
        case 'table':
            {
                const title = readRequiredString(raw.title, `${label}.title`);
                assertMaxChars(title, `${label}.title`, 28);
                const columns = readStringArray(raw.columns, `${label}.columns`, {
                    required: true,
                    maxItems: 5,
                    maxChars: 16
                }).map((column)=>column.replace(/\s+/gu, ' '));
                if (!Array.isArray(raw.rows) || raw.rows.length === 0 || raw.rows.length > 6) {
                    throw new Error(`${label}.rows 必须包含 1 至 6 行`);
                }
                const rows = raw.rows.map((row, rowIndex)=>{
                    const cells = readStringArray(row, `${label}.rows[${rowIndex}]`, {
                        required: true,
                        maxItems: columns.length,
                        maxChars: 48
                    });
                    if (cells.length !== columns.length) {
                        throw new Error(`${label}.rows[${rowIndex}] 列数必须与 columns 一致`);
                    }
                    return cells.map((cell)=>cell.replace(/\s+/gu, ' '));
                });
                const note = readOptionalString(raw.note, `${label}.note`)?.replace(/\s+/gu, ' ');
                assertMaxChars(note, `${label}.note`, 100);
                return {
                    type,
                    title,
                    columns,
                    rows,
                    ...note ? {
                        note
                    } : {}
                };
            }
        case 'cover':
            {
                const title = readRequiredString(raw.title, `${label}.title`);
                const subtitle = readOptionalString(raw.subtitle, `${label}.subtitle`);
                assertMaxChars(title, `${label}.title`, manifest.limits.titleMaxChars);
                assertMaxChars(subtitle, `${label}.subtitle`, manifest.limits.subtitleMaxChars);
                return subtitle ? {
                    type,
                    title,
                    subtitle
                } : {
                    type,
                    title
                };
            }
        case 'agenda':
            {
                const title = readOptionalString(raw.title, `${label}.title`) ?? '目录';
                const items = readStringArray(raw.items, `${label}.items`, {
                    required: true,
                    maxItems: manifest.limits.itemMaxItems,
                    maxChars: manifest.limits.itemMaxChars
                });
                assertMaxChars(title, `${label}.title`, manifest.limits.titleMaxChars);
                return {
                    type,
                    title,
                    items
                };
            }
        case 'key-message':
            {
                const title = readRequiredString(raw.title, `${label}.title`);
                const body = readOptionalString(raw.body, `${label}.body`);
                const bullets = readStringArray(raw.bullets, `${label}.bullets`, {
                    maxItems: manifest.limits.bulletMaxItems,
                    maxChars: manifest.limits.bulletMaxChars
                });
                assertMaxChars(title, `${label}.title`, manifest.limits.titleMaxChars);
                assertMaxChars(body, `${label}.body`, manifest.limits.bodyMaxChars);
                return {
                    type,
                    title,
                    ...body ? {
                        body
                    } : {},
                    ...bullets.length > 0 ? {
                        bullets
                    } : {}
                };
            }
        case 'chart-with-insights':
            {
                const title = readRequiredString(raw.title, `${label}.title`);
                const chart = readChartSpec(raw.chart, `${label}.chart`);
                const insights = readStringArray(raw.insights, `${label}.insights`, {
                    required: true,
                    maxItems: manifest.limits.insightMaxItems,
                    maxChars: manifest.limits.insightMaxChars
                });
                assertMaxChars(title, `${label}.title`, manifest.limits.titleMaxChars);
                return {
                    type,
                    title,
                    chart,
                    insights
                };
            }
        case 'closing':
            {
                const title = readOptionalString(raw.title, `${label}.title`) ?? '谢谢';
                const subtitle = readOptionalString(raw.subtitle, `${label}.subtitle`);
                const nextSteps = readStringArray(raw.nextSteps, `${label}.nextSteps`, {
                    maxItems: manifest.limits.bulletMaxItems,
                    maxChars: manifest.limits.bulletMaxChars
                });
                const contact = readOptionalString(raw.contact, `${label}.contact`);
                assertMaxChars(title, `${label}.title`, manifest.limits.titleMaxChars);
                assertMaxChars(subtitle, `${label}.subtitle`, manifest.limits.subtitleMaxChars);
                return {
                    type,
                    title,
                    ...subtitle ? {
                        subtitle
                    } : {},
                    ...nextSteps.length > 0 ? {
                        nextSteps
                    } : {},
                    ...contact ? {
                        contact
                    } : {}
                };
            }
        default:
            throw new Error(`${label}.type 不支持: ${type}`);
    }
}
export function validateDeckGenerationSpec(raw) {
    if (!isRecord(raw)) {
        throw new Error('deck required');
    }
    const themeId = readOptionalString(raw.themeId, 'themeId') ?? BUILT_IN_PRESENTATION_THEME_ID;
    if (themeId !== BUILT_IN_PRESENTATION_THEME_ID) throw new Error(`themeId 仅支持 ${BUILT_IN_PRESENTATION_THEME_ID}`);
    const title = readOptionalString(raw.title, 'title');
    assertMaxChars(title, 'title', 36);
    const rawSlides = raw.slides;
    if (!Array.isArray(rawSlides) || rawSlides.length === 0) {
        throw new Error('slides required');
    }
    if (rawSlides.length > 20) {
        throw new Error('slides 最多 20 项');
    }
    const slides = rawSlides.map(normalizeSlide);
    for (const [index, slide] of slides.entries()){
        if (slide.type !== 'chart-with-insights') continue;
        const labels = [
            ...slide.chart.x,
            ...slide.chart.series.map((series)=>series.name)
        ];
        if (labels.some((label)=>label.startsWith('=') || label.startsWith('{='))) {
            throw new Error(`slides[${index}].chart 分类和系列名称不能以 = 或 {= 开头`);
        }
    }
    return {
        themeId,
        ...title ? {
            title
        } : {},
        slides
    };
}
