import { unverifiedRevision } from './review-scope.js';
import { privateReportText } from './report-privacy.js';
import { losesMetric } from './verified-metric.js';
import { revisionRisk } from './revision-check.js';
import { reviewReport, checkReportFile, bindTargets } from './report-editor.js';
import { openingReview } from './scenario-writing.js';
import { reviewContent } from './quality.js';
import { registerQualityTools, revisionSummary, inspectFile } from './quality-files.js';
import { readFile } from 'node:fs/promises';
import { join, extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
import z from '@deepseek-ai/schemastery';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { validateDeckGenerationSpec } from './presentation-schema.js';
import { loadPresentationCatalog } from './presentation-catalog.js';
import { validateDocumentEdits, validateDocumentSpec } from './document-schema.js';
import { exportOfficePdf } from './pdf-export.js';
import { listExcelTemplates } from './excel-generate.js';
import { workbookTask } from './workbook-task.js';
import { checkRuntime, OfficeError, outputFilename, packagedInterpreter, readInput, previewPresentation, runOffice } from './runtime.js';
export const name = 'product-pm-office';
export const inject = [
    'tools',
    'fs',
    'workingDirectory',
    'skills',
    'subprocess',
    'sandbox',
    'sandboxPolicy'
];
export const Config = z.object({
    timeoutMs: z.number().default(60000),
    maxFileBytes: z.number().default(20971520),
    maxPayloadBytes: z.number().default(41943040),
    graceMs: z.number().default(1000)
});
const artifactOutput = {
    schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
            path: {
                type: 'string',
                required: true
            },
            fileName: {
                type: 'string',
                required: true
            },
            size: {
                type: 'integer',
                required: true
            },
            summary: {
                type: 'array',
                items: {
                    type: 'string'
                },
                required: true
            }
        }
    },
    render: (_args, value)=>[
            {
                type: 'text',
                text: `已生成 ${value.fileName}（${value.size} 字节）。${value.summary.join('；')}。${value.summary.some((s)=>/图表 .*极差|序列并未逐期|方向矛盾|复算为|分母或基期为零|单位不同，未复算/u.test(s)) ? "数字有冲突，只能作为待核稿。保留原句和复算式，先向用户说明，不能直接作为定稿。" : ""}请检查内容后调用 present({"files":[{"path":${JSON.stringify(value.path)}}]}) 交付真实文件。`
            }
        ]
};
function record(value, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new OfficeError('OFFICE_ARGUMENT', `${label} 必须是对象。`);
    return value;
}
function operations(value) {
    if (!Array.isArray(value) || value.length === 0 || value.length > 100) throw new OfficeError('OFFICE_ARGUMENT', 'operations 必须包含 1 至 100 项编辑操作。');
    for (const operation of value){
        const row = record(operation, 'operation');
        if (![
            'docx.replaceText',
            'xlsx.setCells',
            'xlsx.fillRows',
            'pptx.replaceText',
            'pptx.fillShapes',
            'pptx.addSlideFromLayout'
        ].includes(String(row.type))) {
            throw new OfficeError('OFFICE_ARGUMENT', '不支持该编辑操作，请使用已公布的操作类型。');
        }
    }
    return value;
}
export async function apply(ctx, config) {
    const resolved = {
        python: packagedInterpreter(),
        timeoutMs: config.timeoutMs,
        graceMs: config.graceMs,
        maxFileBytes: config.maxFileBytes,
        maxPayloadBytes: config.maxPayloadBytes,
        assetRoot: fileURLToPath(new URL('../assets/', import.meta.url))
    };
    await checkRuntime(resolved);
    const presentationCatalog = await loadPresentationCatalog(resolved.assetRoot, resolved.maxFileBytes);
    const skillDirectory = join(resolved.assetRoot, 'pm-report');
    const skill = await readFile(join(skillDirectory, 'SKILL.md'), 'utf8');
    ctx.skills.register({
        name: 'pm-report',
        description: '按用途自动选模板，生成可编辑 PPT。',
        content: skill.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/u, '').trim(),
        source: 'bundled',
        resourceBase: {
            kind: 'directory',
            path: skillDirectory
        },
        invocation: {
            modelInvocable: true,
            userInvocable: true
        }
    });
    ctx.inject([
        'productPmKnowledge'
    ], (scope)=>{
        scope.effect(()=>scope.productPmKnowledge.attachSelfCheck(async (agent, signal)=>{
                const name = '工作台自检-' + randomUUID().slice(0, 8) + '.docx';
                const result = await runOffice(ctx, resolved, {
                    agent,
                    signal
                }, name, {
                    mode: 'createDocument',
                    diagnostic: true,
                    document: {
                        title: '工作台办公组件自检',
                        blocks: [
                            {
                                type: 'paragraph',
                                text: '中文文档生成与工作区另存测试。此文件可删除。'
                            }
                        ]
                    }
                });
                return result.fileName;
            }));
    });
    registerQualityTools(ctx, resolved);
    const reviewed = new WeakMap();
    function inTurn(exec) {
        const session = exec.agent?.session;
        if (!session?.deriveMessages) return;
        const turn = session.deriveMessages().filter((m)=>m.role === 'user' && m.source.kind === 'user').length;
        let record = reviewed.get(session);
        if (!record || record.turn !== turn) {
            record = {
                turn,
                files: new Map()
            };
            reviewed.set(session, record);
        }
        return record.files;
    }
    async function afterReview(exec, bytes, signal, texts, notes, metrics = [], timing = new Set()) {
        const lines = await checkReportFile(bytes, signal, texts);
        if (notes.filter((v)=>v.startsWith('独立审校 ')).length === 2) {
            inTurn(exec)?.set(createHash('sha256').update(bytes).digest('hex'), {
                metrics,
                timing
            });
            if (metrics.length) lines.push('原件反复确认的实绩指标请保留。原件没有提供样本量时可在交付说明提示，不能因此从整份汇报中删去实测指标。');
            lines.push('已审校。若无实质遗漏、事实错误或文字遮挡，请直接交付。自然换行、少数字单独一行不必修改。');
        }
        return lines;
    }
    const lifetime = new AbortController();
    const active = new Set();
    ctx.effect(()=>async ()=>{
            lifetime.abort(new OfficeError('OFFICE_UNLOADED', '办公能力已卸载，运行中的操作已取消。'));
            await Promise.allSettled([
                ...active
            ]);
        });
    const tracked = (exec, run)=>{
        const task = run(AbortSignal.any([
            exec.signal,
            lifetime.signal
        ]));
        active.add(task);
        void task.finally(()=>active.delete(task)).catch(()=>{});
        return task;
    };
    ctx.tools.register(defineTool({
        name: 'office_list_templates',
        description: '查询单一模板时传 templateId，避免读无关目录。查看Excel 模板的准确 templateId、tableKey、fields、columns、必填与枚举规则。仅使用目录内字段，非必填未知值可以省略或用 null，required 项必须有值。生成前先查目录，不编造字段。',
        parameters: {
            templateId: {
                type: 'string',
                description: '可选。普通竞品矩阵 pm-competitor-matrix-v1，版本计划 pm-release-plan-v1，需求 pm-requirements-v1。省略时返回全部模板。'
            }
        },
        output: {
            schema: {
                type: 'json'
            },
            render: (_args, value)=>[
                    {
                        type: 'text',
                        text: JSON.stringify(value)
                    }
                ]
        },
        async execute (args) {
            const rows = listExcelTemplates().filter((t)=>!args?.templateId || args.templateId === t.id);
            if (!rows.length) throw new OfficeError('OFFICE_ARGUMENT', '未找到该工作簿模板。省略 templateId 查看目录。');
            return JSON.parse(JSON.stringify(rows));
        }
    }));
    ctx.tools.register(defineTool({
        name: 'office_export_pdf',
        description: '仅在用户明确要求 PDF 时使用。普通材料直接交付可编辑 DOCX、XLSX 或 PPTX；检查版面请优先使用文档渲染，不能把检查用 PDF 作为成品。导出保留源文件，重名、只读或源文件变化时停止。不支持编辑 PDF 内容。',
        parameters: {
            path: {
                type: 'string',
                required: true,
                description: '工作区内已有 Office 文件路径；不接受目录或符号链接。'
            },
            outputName: {
                type: 'string',
                description: '新 PDF 文件名，不含目录，不能覆盖已有文件。'
            }
        },
        output: artifactOutput,
        async execute (args, exec) {
            return tracked(exec, async (signal)=>{
                signal.throwIfAborted();
                const stem = basename(args.path, extname(args.path));
                const filename = outputFilename(args.outputName ?? `${stem}-${randomUUID().slice(0, 8)}.pdf`, '.pdf');
                return exportOfficePdf(ctx, resolved, {
                    ...exec,
                    signal
                }, args.path, filename);
            });
        }
    }));
    ctx.tools.register(defineTool({
        name: 'office_create_document',
        description: '新建原生可编辑 DOCX。周报如需同时交付正文，回复时把核准后的同文放在唯一的 text 代码块中。支持标题、正文段落、1至3级标题和表格。事实需有依据，建议和推算须说明理由与假设。无法确认的事项标出所需材料和核查方法。不修改上传文件，不支持宏、复杂媒体或 PDF 编辑。成功后检查文件并调用 present 交付。',
        parameters: {
            document: {
                type: 'json',
                required: true,
                description: '{title,blocks:[{type:"paragraph",text},{type:"heading",text,level?:1|2|3},{type:"table",columns:[列名],rows:[[单元格文本]]}]}；blocks最多100项，表格最多12列100行，行列数一致。仅选择需要的内容。'
            },
            outputName: {
                type: 'string',
                description: '新 DOCX 文件名，不含目录；已有同名文件不会被覆盖。'
            }
        },
        output: artifactOutput,
        async execute (args, exec) {
            return tracked(exec, async (signal)=>{
                signal.throwIfAborted();
                const document = validateDocumentSpec(args.document);
                const filename = outputFilename(args.outputName ?? `工作台文档-${randomUUID().slice(0, 8)}.docx`, '.docx');
                return runOffice(ctx, resolved, {
                    ...exec,
                    signal
                }, filename, {
                    mode: 'createDocument',
                    document,
                    notes: reviewContent('document', document)
                });
            });
        }
    }));
    ctx.tools.register(defineTool({
        name: 'office_list_presentation_templates',
        description: '制作 PPT 前查询场景模板目录。先按任务场景选模板，再传 templateId 查询对应页序、准确字段和字数限制。',
        parameters: {
            templateId: {
                type: 'string',
                description: '留空查看目录；传场景模板 ID 查看字段。'
            }
        },
        output: {
            schema: {
                type: 'json'
            },
            render: (_args, value)=>[
                    {
                        type: 'text',
                        text: JSON.stringify(value)
                    }
                ]
        },
        async execute (args) {
            return JSON.parse(JSON.stringify(presentationCatalog.list(args.templateId)));
        }
    }));
    const editorial = {
        sourceFiles: {
            type: 'json',
            description: '用于独立审校的本次已授权原件路径数组，最多4份 DOCX、PPTX、XLSX 或 PDF。只传用户选中的附件或明确指定的文件，不能传自行整理的底稿。'
        },
        keepText: {
            type: 'boolean',
            description: '仅在用户要求原文不动、仅排版或关闭自动改写时设 true。默认以本会话模型逐段核稿改写。'
        }
    };
    const illustrations = {
        type: 'json',
        description: '可选，最多3张原稿配图，每张单独一页。[{path,title,points:[要点]}]。只可用本次材料中已查看、适宜展示的 PNG/JPEG 工作区图片。1至3条要点，各最多60字。讨论稿插在首张正文后，通用稿插在封面和首张正文后。'
    };
    async function exhibits(raw, exec) {
        if (raw === undefined) return [];
        if (!Array.isArray(raw) || raw.length > 3) throw new OfficeError('OFFICE_ARGUMENT', 'illustrations 请传至多三张配图的数组。');
        let total = 0;
        const result = [];
        for (const x of raw){
            const { path, title, points } = record(x, 'illustrations');
            if (typeof path !== 'string' || !/[.](png|jpe?g)$/iu.test(path) || typeof title !== 'string' || !title.trim() || title.length > 28 || !Array.isArray(points) || points.length < 1 || points.length > 3 || points.some((y)=>typeof y !== 'string' || !y.trim() || y.length > 60 || /[\p{Cc}\p{Cs}]/u.test(y)) || /[\p{Cc}\p{Cs}]/u.test(title)) throw new OfficeError('OFFICE_ARGUMENT', '每页请传 PNG 或 JPEG 的 path、28 字以内的 title 和 1 至 3 个 points 字符串，每条至多 60 字。');
            const input = await readInput(ctx, exec, path, resolved);
            total += input.length;
            if (total > 10_000_000 || !(input.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' || input.subarray(0, 3).toString('hex') === 'ffd8ff')) throw new OfficeError('OFFICE_ARGUMENT', '仅支持真实 PNG/JPEG，原图合计不超过 10 MB。');
            result.push({
                type: 'illustration',
                title,
                points,
                image: input.toString('base64')
            });
        }
        return result;
    }
    const sceneParameters = {
        illustrations,
        templateId: {
            type: 'string',
            required: true,
            description: '目录中的场景模板 ID。'
        },
        headings: {
            type: 'json',
            description: '讨论稿可传 {字段名:对应正文页的结论标题}。每页取该页首个已指定标题，最多28字。预排检查实际标题与页数。'
        },
        labels: {
            type: 'json',
            description: '讨论稿可传 {字段名:该行小标题}，限已填写的正文字段，最多12字。用读者关心的业务问题，不照抄模板长字段名。'
        },
        lead: {
            type: 'json',
            description: '讨论稿可选的首张正文页。key-message 的 body 最多 120 字，bullets 最多 3 条各 42 字。chart-with-insights 最多 3 条 insights 各 36 字。table 传 columns、rows。开头交代产品和客户任务、现有困难与进展。方案先讲价值与安排，最后写评审意见。'
        },
        flow: {
            type: 'json',
            description: '可选，在正文及附录末尾增加一页流程图。{type:"flow",title,body?,steps:[{actor,action}],exception}，2至5步，列出异常处理人。'
        },
        mode: {
            type: 'string',
            description: 'discussion 按已有依据制作讨论稿，缺项仅在工具回执中列出，优先呈现影响判断的事实。full 完整保留原模板，空项留白，缺项写进逐页备注。未指定时默认 discussion，用户明确要求完整模板或全部字段齐备时才用 full。'
        },
        fields: {
            type: 'json',
            required: true,
            description: '仅使用目录规定的字段名和值。值必须为字符串，多行可使用换行。_r1c1 等表格字段按行列成组填写，同一行讲同一事项，未提供的格子不要填假值。选填字段可省略，未知选填内容请省略，不得用占位词填满表格。'
        }
    };
    async function scenePayload(exec, args) {
        const template = await presentationCatalog.prepare(args.templateId, args.fields, args.mode ?? 'discussion');
        const notes = reviewContent('template', {
            templateId: args.templateId,
            slots: template.slots,
            presentationMode: template.presentationMode
        });
        const lead = args.lead === undefined ? undefined : validateDeckGenerationSpec({
            slides: [
                args.lead
            ]
        }).slides[0];
        if (lead) {
            if (template.presentationMode !== 'discussion' || ![
                'key-message',
                'chart-with-insights',
                'table'
            ].includes(lead.type)) throw new OfficeError('OFFICE_ARGUMENT', 'lead 仅支持讨论稿中的要点、图表或表格。');
            notes.push(...reviewContent('deck', {
                slides: [
                    lead
                ]
            }));
        }
        const flow = args.flow === undefined ? undefined : validateDeckGenerationSpec({
            slides: [
                args.flow
            ]
        }).slides[0];
        if (flow !== undefined) {
            if (flow.type !== 'flow') throw new OfficeError('OFFICE_ARGUMENT', '模板补充页须为 flow 流程页。');
            notes.push(...reviewContent('deck', {
                slides: [
                    flow
                ]
            }));
        }
        const captions = (kind, limit)=>{
            if (args[kind] === undefined) return;
            if (template.presentationMode !== 'discussion') throw new OfficeError('OFFICE_ARGUMENT', '完整模板不能替换固定标题。');
            const entries = Object.entries(record(args[kind], kind));
            for (const [key, text] of entries){
                if (!template.slots.slice(1).some((s)=>Object.hasOwn(s, key) && s[key]) || typeof text !== 'string' || !text.trim() || Array.from(text).length > limit || /[\p{Cc}\p{Cs}]/u.test(text)) {
                    throw new OfficeError('OFFICE_ARGUMENT', kind + ' 请使用有内容的正文字段名，并填写不超过 ' + limit + ' 字的单行标题。');
                }
            }
            return Object.fromEntries(entries);
        };
        const headings = captions('headings', 28), labels = captions('labels', 12);
        if (headings || labels) notes.push(...reviewContent('deck', {
            slides: [
                {
                    type: 'key-message',
                    title: '正文标题',
                    bullets: [
                        ...Object.values(headings ?? {}),
                        ...Object.values(labels ?? {})
                    ]
                }
            ]
        }, {
            textOnly: true
        }));
        if (template.presentationMode === 'discussion') notes.unshift(...openingReview(args.templateId, lead, template.slots, headings));
        const pictures = await exhibits(args.illustrations, exec);
        if (pictures.length && template.presentationMode !== 'discussion') throw new OfficeError('OFFICE_ARGUMENT', '完整模板保留页序，不能插入配图页。');
        for (const pic of pictures)notes.push(...reviewContent('deck', {
            slides: [
                {
                    type: 'key-message',
                    title: pic.title,
                    bullets: pic.points
                }
            ]
        }, {
            textOnly: true
        }));
        return {
            notes,
            flow,
            lead,
            headings,
            labels,
            pictures,
            ...template
        };
    }
    ctx.tools.register(defineTool({
        name: 'office_preview_presentation',
        description: '按场景真实排版预览正文页数、留白页及未填字段。不生成文件。用户要求先预览时，展示预排结果和影响决策的缺口，等确认后再制作。',
        parameters: sceneParameters,
        output: {
            schema: {
                type: 'json'
            },
            render: (_args, value)=>[
                    {
                        type: 'text',
                        text: JSON.stringify(value)
                    }
                ]
        },
        async execute (args, exec) {
            return tracked(exec, async (signal)=>previewPresentation(ctx, resolved, {
                    ...exec,
                    signal
                }, await scenePayload({
                    ...exec,
                    signal
                }, args)));
        }
    }));
    ctx.tools.register(defineTool({
        name: 'office_create_template_presentation',
        description: '按场景模板制作原生可编辑 PPTX，适用于产品落地实施、研发验收、产品进展与规划、产品发布。先用 office_list_presentation_templates 查询字段。完成后调用 present 交付。',
        parameters: {
            ...sceneParameters,
            ...editorial,
            outputName: {
                type: 'string',
                description: '新文件名，仅文件名，不能覆盖已有文件。'
            }
        },
        output: artifactOutput,
        async execute (args, exec) {
            return tracked(exec, async (signal)=>{
                signal.throwIfAborted();
                const context = {
                    ...exec,
                    signal
                };
                const original = await scenePayload(context, args);
                const limits = presentationCatalog.fieldLimits(args.templateId);
                const review = await reviewReport(ctx, context, resolved, args, limits, (d)=>{
                    if (d.lead) validateDeckGenerationSpec({
                        slides: [
                            d.lead
                        ]
                    });
                    if (d.flow) validateDeckGenerationSpec({
                        slides: [
                            d.flow
                        ]
                    });
                });
                let template = original;
                try {
                    if (review.draft !== args) template = await scenePayload(context, review.draft);
                } catch  {
                    signal.throwIfAborted();
                    review.notes = [
                        '审校改写未满足模板要求，本次采用 0 处改写。实际输出为原稿，须重新送审。'
                    ];
                }
                signal.throwIfAborted();
                const filename = outputFilename(args.outputName ?? `${template.templateName}-${randomUUID().slice(0, 8)}.pptx`, '.pptx');
                const chosen = template === original ? args : review.draft;
                const texts = bindTargets(chosen, limits).targets.filter((t)=>!t.field.startsWith('labels.') && !t.field.startsWith('headings.')).map((t)=>t.text);
                return runOffice(ctx, resolved, context, filename, {
                    mode: 'createTemplatePresentation',
                    ...template,
                    notes: [
                        ...template.notes,
                        ...review.notes
                    ]
                }, (bytes)=>afterReview(exec, bytes, signal, texts, review.notes, 'metricKeys' in review ? review.metricKeys : [], 'timing' in review ? review.timing : undefined));
            });
        }
    }));
    ctx.tools.register(defineTool({
        name: 'office_create_presentation',
        description: '从结构化 deck 生成通用原生可编辑 PPTX。简短周报月报按事实密度合页。首次汇报先从客户场景和原有困难说起，说明因此开展的工作，再落到结果与业务价值。每页有可据以作判断的结论，标题和正文不重复。当前差距和下期安排涉及相同事项时合成一表，按对象写明现有结果、还要验证什么及如何据此判断，不能把计划改成否定句当问题。多产品汇报按原件标题标明每一项产品归属，不用操作系统或版本号代替产品名。长表将待修复故障及影响放在前面，每页同类进展宜列三至四项，短句说明结果。跨期稿的当前需要只取最近一期明列事项，历史事项放回对应月份。进展按同一表格分行，禁止连续用多页key-message拆解一份清单。没有专项协调要求时只用一句交代，不为此单列一页。原件有明确时段的，标题沿用原时段。做 PPT 时先查询 office_list_presentation_templates；匹配产品打造、研发验收、进展规划、发布方案时使用场景模板工具。通用汇报省略 themeId 使用中国联通与联通数科双 Logo 版式。成功后调用 present 交付。',
        parameters: {
            illustrations,
            ...editorial,
            deck: {
                type: 'json',
                required: true,
                description: '对象 {themeId?,title?,slides:[{type:"cover",title,subtitle?},{type:"agenda",items:[]},{type:"key-message",title,body?,bullets?},{type:"flow",title,steps:[{actor,action}],exception},{type:"alternatives",title,options:[{name,formula,result},{name,formula,result}],note?},{type:"table",title,body?,layout?,columns:[],rows:[[]],note?},{type:"chart-with-insights",title,body?,chart:{kind:"bar"或"line",x:[],series:[{name,values:[]}]},insights:[]},{type:"closing",title?,nextSteps?}]}。最多20页。流程使用 flow，列出2至5个步骤与异常处理人。互斥方案使用 alternatives。表格和流程可用body写90字内背景。表格用note写判断和业务作用，layout选matrix（分项）、comparison（前后对比）、ledger（数据）、timeline（时间节点）、evidence（短表配结论）。每表最多5列6行，每格48字。带body的流程每步动作最多40字、exception最多65字。图表的分类和系列名称各不超过18字，单位写入系列名称，补充统计范围时可用单行body（最多52字）。'
            },
            outputName: {
                type: 'string',
                description: '仅文件名。按封面主标题和报告期命名，勿用附件路径、父目录或项目名称替换正式标题。'
            }
        },
        output: artifactOutput,
        async execute (args, exec) {
            return tracked(exec, async (signal)=>{
                signal.throwIfAborted();
                validateDeckGenerationSpec(args.deck);
                const context = {
                    ...exec,
                    signal
                };
                const review = await reviewReport(ctx, context, resolved, args, {}, (d)=>{
                    validateDeckGenerationSpec(d.deck);
                });
                const deck = validateDeckGenerationSpec(review.draft.deck);
                const filename = outputFilename(args.outputName ?? `通用汇报-${randomUUID().slice(0, 8)}.pptx`, '.pptx');
                const pictures = await exhibits(review.draft.illustrations, context);
                const notes = reviewContent('deck', deck);
                for (const pic of pictures)notes.push(...reviewContent('deck', {
                    slides: [
                        {
                            type: 'key-message',
                            title: pic.title,
                            bullets: pic.points
                        }
                    ]
                }, {
                    textOnly: true
                }));
                const texts = bindTargets(review.draft).targets.map((t)=>t.text);
                return runOffice(ctx, resolved, context, filename, {
                    mode: 'createPresentation',
                    deck,
                    pictures,
                    notes: [
                        ...notes,
                        ...review.notes
                    ]
                }, (bytes)=>afterReview(exec, bytes, signal, texts, review.notes, 'metricKeys' in review ? review.metricKeys : [], 'timing' in review ? review.timing : undefined));
            });
        }
    }));
    ctx.tools.register(defineTool({
        name: 'office_generate_workbook',
        description: '依据 office_list_templates 的模板生成真实 XLSX。常规竞品与版本规划可用目录中 placement 为 overview 的五个 fields 字段生成独立业务首页，每项至多180字，详表或五表底稿可省略。保留必填、枚举、日期校验与汇总公式；不要把缺项写为已完成。返回文件后调用 present。',
        parameters: {
            spec: {
                type: 'json',
                required: true,
                description: '{templateId,title?,period?,fields:{...},tables:{模板tableKey:[行对象]},outputName?}；先查office_list_templates获得准确字段。'
            }
        },
        output: artifactOutput,
        async execute (args, exec) {
            return tracked(exec, async (signal)=>{
                signal.throwIfAborted();
                const raw = record(args.spec, 'spec');
                const notes = reviewContent('workbook', raw);
                const result = await workbookTask({
                    kind: 'create',
                    spec: raw
                }, signal, resolved.timeoutMs);
                signal.throwIfAborted();
                if (result.buffer.length > resolved.maxFileBytes) throw new OfficeError('OFFICE_OUTPUT_LIMIT', '工作簿超过文件大小限制，请拆分数据。');
                const filename = outputFilename(typeof raw.outputName === 'string' ? raw.outputName : `${result.templateName}-${randomUUID().slice(0, 8)}.xlsx`, '.xlsx');
                return runOffice(ctx, resolved, {
                    ...exec,
                    signal
                }, filename, {
                    mode: 'writeWorkbook',
                    templatePrintLayout: true,
                    notes,
                    bufferBase64: result.buffer.toString('base64'),
                    summary: result.summary
                });
            });
        }
    }));
    ctx.tools.register(defineTool({
        name: 'office_edit_document',
        description: '编辑工作区现有 DOCX/XLSX/PPTX 并另存新文件，保留源文件。docx.replaceText定点替换正文或表格文字；xlsx.setCells按地址写值；xlsx.fillRows按表头填行/复制模板样式；pptx.replaceText替换文字；pptx.fillShapes按对象名写文字；pptx.addSlideFromLayout按现有版式增页。完成后检查并用present交付。',
        parameters: {
            path: {
                type: 'string',
                required: true
            },
            correctionReason: {
                type: 'string',
                description: '仅当本轮审校成稿仍有实质错误需调整事实或范围时填写。写明受影响位置、原件依据及更正内容，不因普通换行缩写指标。'
            },
            sourceDigest: {
                type: 'string',
                description: '跨稿复查后请传所选基稿在 office_review_files 中的 version（SHA-256）。若已改变将停止本次修改。'
            },
            operations: {
                type: 'json',
                required: true,
                description: '操作数组。docx.replaceText:{type,find,replace,occurrence?}；仅正文和表格中的单行精确匹配；同一批次全部按修改前原文定位，范围不得重叠。不指定 occurrence 时必须唯一，有多处时确认用户指定的第几处（从1起）。xlsx.setCells:{type,sheet,cells:{A1:值}}；xlsx.fillRows:{type,sheet,headerRow?,startRow?,templateRow?,rows:[按表头命名的对象]}；pptx.replaceText:{type,find,replace,slide?}；pptx.fillShapes:{type,slide?,shapes:[{name,text}]}；pptx.addSlideFromLayout:{type,layout?,title?,body?,shapes?}。slide为1起编号。增页标题和正文使用非空字符串，可省略。一次回填中每个对象只能指定一次，不得覆盖同一操作已填的标题或正文。'
            },
            outputName: {
                type: 'string'
            }
        },
        output: artifactOutput,
        async execute (args, exec) {
            return tracked(exec, async (signal)=>{
                const extension = extname(args.path).toLowerCase();
                if (extension !== '.docx' && extension !== '.pptx' && extension !== '.xlsx') throw new OfficeError('OFFICE_INPUT_TYPE', '当前仅支持 .docx、.xlsx 和 .pptx，请提供对应文件。');
                const edits = operations(args.operations);
                if (edits.some((op)=>!op.type.startsWith(extension.slice(1) + '.'))) throw new OfficeError('OFFICE_ARGUMENT', '操作类型必须与文件格式一致。');
                const documentEdits = extension === '.docx' ? validateDocumentEdits(edits) : undefined;
                const input = await readInput(ctx, {
                    ...exec,
                    signal
                }, args.path, resolved);
                if (args.sourceDigest !== undefined && createHash('sha256').update(input).digest('hex') !== args.sourceDigest) throw new OfficeError('OFFICE_CHANGED', '复查后基稿已变更，请重新核对受影响位置。');
                const known = extension === '.pptx' ? inTurn(exec) : undefined;
                const proof = known?.get(createHash('sha256').update(input).digest('hex'));
                const keys = proof?.metrics;
                const sameTurn = proof !== undefined;
                if (proof) {
                    const problem = unverifiedRevision(edits, proof.timing);
                    if (problem) throw new OfficeError('OFFICE_ARGUMENT', problem);
                }
                if (keys?.length && edits.some((e)=>e.type === 'pptx.replaceText')) {
                    const snapshot = await inspectFile({
                        path: args.path
                    }, input, signal);
                    if (losesMetric(keys, snapshot.positions, edits)) throw new OfficeError('OFFICE_ARGUMENT', '本次替换会删除原件中多次确认、全稿仅存的实绩指标。请保留指标、原值和范围，只修正其他内容。缺少样本量可在回复说明，不用另存删减版。');
                }
                if (sameTurn && edits.some((op)=>op.type === 'pptx.replaceText' ? privateReportText(op.replace) : privateReportText(op))) throw new OfficeError('OFFICE_ARGUMENT', '修订包含个人敏感原因。仅保留工作进度、影响及处理安排。');
                const risks = sameTurn ? revisionRisk(edits) : [];
                if (risks.length && (!args.correctionReason || args.correctionReason.trim().length < 8)) throw new OfficeError('OFFICE_ARGUMENT', '改动会影响本轮已审校稿件的事实或限定。' + risks.join('，') + '。保留准确原句。确有实质错误时，根据原件核对后在 correctionReason 写明位置、依据及更正内容再改。');
                const postRead = async (bytes)=>{
                    const summary = await revisionSummary(input, args.path, edits, signal, bytes);
                    if (sameTurn) known?.set(createHash('sha256').update(bytes).digest('hex'), proof);
                    if (risks.length) summary.push('本次修改涉及 ' + risks.join('，') + '。请再次核对原件与修订页。');
                    return summary;
                };
                const filename = outputFilename(args.outputName ?? `编辑结果-${randomUUID().slice(0, 8)}${extension}`, extension);
                if (documentEdits !== undefined) {
                    return runOffice(ctx, resolved, {
                        ...exec,
                        signal
                    }, filename, {
                        mode: 'editDocument',
                        sourceName: basename(args.path),
                        inputBase64: input.toString('base64'),
                        operations: documentEdits
                    }, postRead);
                }
                if (extension === '.xlsx') {
                    const result = await workbookTask({
                        kind: 'edit',
                        input,
                        edits
                    }, signal, resolved.timeoutMs);
                    signal.throwIfAborted();
                    return runOffice(ctx, resolved, {
                        ...exec,
                        signal
                    }, filename, {
                        mode: 'writeWorkbook',
                        sourceName: basename(args.path),
                        bufferBase64: result.buffer.toString('base64'),
                        summary: result.summary
                    }, postRead);
                }
                return runOffice(ctx, resolved, {
                    ...exec,
                    signal
                }, filename, {
                    mode: 'editPresentation',
                    sourceName: basename(args.path),
                    inputBase64: input.toString('base64'),
                    operations: edits
                }, postRead);
            });
        }
    }));
}
