import { readFile } from 'node:fs/promises';
import { join, extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import z from '@deepseek-ai/schemastery';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { validateDeckGenerationSpec } from './presentation-schema.js';
import { loadPresentationCatalog } from './presentation-catalog.js';
import { validateDocumentEdits, validateDocumentSpec } from './document-schema.js';
import { exportOfficePdf } from './pdf-export.js';
import { listExcelTemplates, renderExcelWorkbookFromTemplate } from './excel-generate.js';
import { applyXlsxOperations } from './xlsx.js';
import { checkRuntime, OfficeError, outputFilename, packagedInterpreter, readInput, runOffice } from './runtime.js';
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
                text: `已生成 ${value.fileName}（${value.size} 字节）。${value.summary.join('；')}。请检查内容后调用 present({"files":[{"path":${JSON.stringify(value.path)}}]}) 交付真实文件。`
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
        description: '查看Excel 模板的准确 templateId、tableKey、fields、columns、必填与枚举规则。每行必须包含全部 columns.key；非必填未知值使用 null 或空串，required 项必须有值。生成前先查目录，不编造字段。',
        parameters: {},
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
        execute () {
            return Promise.resolve(JSON.parse(JSON.stringify(listExcelTemplates())));
        }
    }));
    ctx.tools.register(defineTool({
        name: 'office_export_pdf',
        description: '将当前工作区内的普通 DOCX、XLSX、PPTX 文件导出为新 PDF。源文件不变；源文件变化、只读权限或同名输出会明确失败。字体替代会提示。成功后检查排版并调用 present 交付。不支持编辑 PDF 内容。',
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
        description: '新建原生可编辑 DOCX，支持标题、正文段落、1至3级标题和表格。仅使用用户提供的事实，未知项保留待确认。不修改上传文件，不支持宏、复杂媒体或 PDF 编辑。成功后检查文件并调用 present 交付。',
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
                    document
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
    ctx.tools.register(defineTool({
        name: 'office_create_template_presentation',
        description: '按场景模板制作原生可编辑 PPTX，适用于产品落地实施、研发验收、产品进展与规划、产品发布。先用 office_list_presentation_templates 查询字段。完成后调用 present 交付。',
        parameters: {
            templateId: {
                type: 'string',
                required: true,
                description: '目录中的场景模板 ID。'
            },
            fields: {
                type: 'json',
                required: true,
                description: '仅使用目录规定的字段名和值。值必须为字符串，多行可使用换行。选填字段可省略，必填事实未知时按上下文标为待确认。'
            },
            outputName: {
                type: 'string',
                description: '新文件名，仅文件名，不能覆盖已有文件。'
            }
        },
        output: artifactOutput,
        async execute (args, exec) {
            return tracked(exec, async (signal)=>{
                signal.throwIfAborted();
                const template = await presentationCatalog.prepare(args.templateId, args.fields);
                signal.throwIfAborted();
                const filename = outputFilename(args.outputName ?? `${template.templateName}-${randomUUID().slice(0, 8)}.pptx`, '.pptx');
                return runOffice(ctx, resolved, {
                    ...exec,
                    signal
                }, filename, {
                    mode: 'createTemplatePresentation',
                    ...template
                });
            });
        }
    }));
    ctx.tools.register(defineTool({
        name: 'office_create_presentation',
        description: '从结构化 deck 生成通用原生可编辑 PPTX。做 PPT 时先查询 office_list_presentation_templates；匹配产品打造、研发验收、进展规划、发布方案时使用场景模板工具。通用汇报省略 themeId 使用中国联通与联通数科双 Logo 版式。成功后调用 present 交付。',
        parameters: {
            deck: {
                type: 'json',
                required: true,
                description: '对象 {themeId?,title?,slides:[{type:"cover",title,subtitle?},{type:"agenda",items:[]},{type:"key-message",title,body?,bullets?},{type:"table",title,columns:[],rows:[[]],note?},{type:"chart-with-insights",title,chart:{kind:"bar",x:[],series:[{name,values:[]}]},insights:[]},{type:"closing",title?,nextSteps?}]}。仅选择需要的页面。table最多5列6行，每格48字。'
            },
            outputName: {
                type: 'string',
                description: '新文件名，仅文件名，不覆盖现有文件。'
            }
        },
        output: artifactOutput,
        async execute (args, exec) {
            return tracked(exec, async (signal)=>{
                signal.throwIfAborted();
                const deck = validateDeckGenerationSpec(args.deck);
                const filename = outputFilename(args.outputName ?? `通用汇报-${randomUUID().slice(0, 8)}.pptx`, '.pptx');
                return runOffice(ctx, resolved, {
                    ...exec,
                    signal
                }, filename, {
                    mode: 'createPresentation',
                    deck
                });
            });
        }
    }));
    ctx.tools.register(defineTool({
        name: 'office_generate_workbook',
        description: '依据 office_list_templates 的模板生成真实 XLSX。保留必填、枚举、日期校验与汇总公式；不要把缺项写为已完成。返回文件后调用 present。',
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
                const result = await renderExcelWorkbookFromTemplate(raw);
                signal.throwIfAborted();
                if (result.buffer.length > resolved.maxFileBytes) throw new OfficeError('OFFICE_OUTPUT_LIMIT', '工作簿超过文件大小限制，请拆分数据。');
                const filename = outputFilename(typeof raw.outputName === 'string' ? raw.outputName : `${result.templateName}-${randomUUID().slice(0, 8)}.xlsx`, '.xlsx');
                return runOffice(ctx, resolved, {
                    ...exec,
                    signal
                }, filename, {
                    mode: 'writeWorkbook',
                    templatePrintLayout: true,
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
            operations: {
                type: 'json',
                required: true,
                description: '操作数组。docx.replaceText:{type,find,replace,occurrence?}；仅正文和表格中的单行精确匹配；不指定 occurrence 时必须唯一，有多处时确认用户指定的第几处（从1起）。xlsx.setCells:{type,sheet,cells:{A1:值}}；xlsx.fillRows:{type,sheet,headerRow?,startRow?,templateRow?,rows:[按表头命名的对象]}；pptx.replaceText:{type,find,replace,slide?}；pptx.fillShapes:{type,slide?,shapes:[{name,text}]}；pptx.addSlideFromLayout:{type,layout?,title?,body?,shapes?}。slide为1起编号。'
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
                const filename = outputFilename(args.outputName ?? `编辑结果-${randomUUID().slice(0, 8)}${extension}`, extension);
                if (documentEdits !== undefined) {
                    return runOffice(ctx, resolved, {
                        ...exec,
                        signal
                    }, filename, {
                        mode: 'editDocument',
                        inputBase64: input.toString('base64'),
                        operations: documentEdits
                    });
                }
                if (extension === '.xlsx') {
                    const result = await applyXlsxOperations(input, edits);
                    signal.throwIfAborted();
                    return runOffice(ctx, resolved, {
                        ...exec,
                        signal
                    }, filename, {
                        mode: 'writeWorkbook',
                        bufferBase64: result.buffer.toString('base64'),
                        summary: result.summary
                    });
                }
                return runOffice(ctx, resolved, {
                    ...exec,
                    signal
                }, filename, {
                    mode: 'editPresentation',
                    inputBase64: input.toString('base64'),
                    operations: edits
                });
            });
        }
    }));
}
