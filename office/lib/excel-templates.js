import { briefFields } from './excel-brief.js';
import { sourceInputs, studyTemplate } from './excel-comparison.js';
export const EXCEL_TEMPLATE_MAX_ROWS = 500;
export const LEGACY_OPERATOR_COMPETITOR_TEMPLATE_ID = 'pm-operator-competitor-matrix-v1';
export const OPERATOR_COMPETITOR_TEMPLATE_ID = 'pm-operator-competitor-matrix-v2';
const operatorStatusValues = [
    '支持',
    '部分支持',
    '不支持',
    '待核实'
];
const legacyOperatorCompetitorTemplate = {
    id: LEGACY_OPERATOR_COMPETITOR_TEMPLATE_ID,
    name: '产品与两家竞品对比矩阵',
    sheetName: '产品与竞品对比',
    tableKey: 'comparisonRows',
    maxRows: EXCEL_TEMPLATE_MAX_ROWS,
    rowHeight: 64,
    accentColor: '315A83',
    summaryColor: 'EBF2F8',
    fields: [
        {
            key: 'productName',
            label: '我方产品',
            required: true,
            valueType: 'text'
        },
        {
            key: 'competitorA',
            label: '竞品 A',
            required: true,
            valueType: 'text'
        },
        {
            key: 'competitorB',
            label: '竞品 B',
            required: true,
            valueType: 'text'
        },
        {
            key: 'checkedDate',
            label: '汇总日',
            notFuture: true,
            required: true,
            valueType: 'date',
            numberFormat: 'yyyy-mm-dd'
        },
        {
            key: 'dataNote',
            label: '产品版本与可比范围',
            required: true,
            valueType: 'text'
        }
    ],
    columns: [
        {
            key: 'dimension',
            label: '比较维度',
            width: 20,
            required: true,
            valueType: 'text'
        },
        {
            key: 'criterion',
            label: '比较口径与适用条件',
            width: 36,
            required: true,
            valueType: 'text'
        },
        {
            key: 'ownStatus',
            label: '我方状态',
            width: 20,
            required: true,
            allowedValues: operatorStatusValues
        },
        {
            key: 'ownEvidence',
            label: '我方证据',
            width: 38,
            valueType: 'text'
        },
        {
            key: 'competitorAStatus',
            label: '竞品 A 状态',
            width: 16,
            required: true,
            allowedValues: operatorStatusValues
        },
        {
            key: 'evidenceA',
            label: '竞品 A 证据',
            width: 44,
            valueType: 'text'
        },
        {
            key: 'competitorBStatus',
            label: '竞品 B 状态',
            width: 16,
            required: true,
            allowedValues: operatorStatusValues
        },
        {
            key: 'evidenceB',
            label: '竞品 B 证据',
            width: 44,
            valueType: 'text'
        },
        {
            key: 'conclusion',
            label: '已核实差异',
            width: 44,
            valueType: 'text'
        },
        {
            key: 'owner',
            label: '核实负责人',
            width: 18,
            emptyLabel: '待确认',
            valueType: 'text'
        }
    ]
};
const operatorCompetitorTemplate = {
    ...legacyOperatorCompetitorTemplate,
    id: OPERATOR_COMPETITOR_TEMPLATE_ID,
    name: '两家竞品对比矩阵',
    sheetName: '竞品对比',
    fields: [
        {
            key: 'scope',
            label: '研究范围',
            required: true,
            valueType: 'text'
        },
        ...legacyOperatorCompetitorTemplate.fields.filter((field)=>field.key !== 'productName')
    ],
    columns: legacyOperatorCompetitorTemplate.columns.filter((column)=>column.key !== 'ownStatus' && column.key !== 'ownEvidence')
};
export const EXCEL_TEMPLATES = [
    {
        id: 'sales-daily-report-v1',
        name: '销售日报',
        sheetName: '销售日报',
        tableKey: 'salesRows',
        maxRows: EXCEL_TEMPLATE_MAX_ROWS,
        fields: [
            {
                key: 'companyName',
                label: '公司'
            },
            {
                key: 'owner',
                label: '负责人'
            }
        ],
        columns: [
            {
                key: 'region',
                label: '区域',
                width: 20,
                required: true,
                valueType: 'text'
            },
            {
                key: 'customerCount',
                label: '客户数',
                width: 12,
                valueType: 'number',
                minimum: 0,
                integer: true,
                numberFormat: '#,##0',
                summary: 'sum'
            },
            {
                key: 'amount',
                label: '销售额（人民币元）',
                valueType: 'number',
                width: 22,
                numberFormat: '#,##0.00',
                summary: 'sum'
            },
            {
                key: 'conversionRate',
                label: '区域转化率',
                valueType: 'number',
                minimum: 0,
                maximum: 1,
                width: 18,
                numberFormat: '0.00%',
                summary: 'average'
            },
            ...[
                '成交数',
                '有效线索数'
            ].map((label, i)=>({
                    key: i ? 'leadCount' : 'dealCount',
                    label,
                    width: 18,
                    valueType: 'number',
                    integer: true,
                    minimum: 0
                }))
        ]
    },
    {
        id: 'project-schedule-v1',
        name: '项目排期',
        sheetName: '项目排期',
        tableKey: 'taskRows',
        dateRange: {
            startKey: 'startDate',
            endKey: 'endDate'
        },
        maxRows: EXCEL_TEMPLATE_MAX_ROWS,
        fields: [
            {
                key: 'projectName',
                label: '项目'
            },
            {
                key: 'owner',
                label: '负责人'
            }
        ],
        columns: [
            {
                key: 'taskName',
                label: '任务',
                width: 24
            },
            {
                key: 'owner',
                label: '负责人',
                width: 14
            },
            {
                key: 'startDate',
                label: '开始日期',
                valueType: 'date',
                width: 16,
                numberFormat: 'yyyy-mm-dd'
            },
            {
                key: 'endDate',
                label: '结束日期',
                valueType: 'date',
                width: 16,
                numberFormat: 'yyyy-mm-dd'
            },
            {
                key: 'status',
                label: '状态',
                width: 14
            }
        ]
    },
    {
        id: 'customer-followup-v1',
        name: '客户跟进',
        sheetName: '客户跟进',
        tableKey: 'customerRows',
        maxRows: EXCEL_TEMPLATE_MAX_ROWS,
        fields: [
            {
                key: 'owner',
                label: '负责人'
            }
        ],
        columns: [
            {
                key: 'customerName',
                label: '客户名称',
                width: 24
            },
            {
                key: 'contact',
                label: '联系人',
                width: 14
            },
            {
                key: 'owner',
                label: '负责人',
                width: 14
            },
            {
                key: 'lastContactDate',
                label: '最近联系',
                valueType: 'date',
                width: 16,
                numberFormat: 'yyyy-mm-dd'
            },
            {
                key: 'nextAction',
                label: '下一步行动',
                width: 26
            },
            {
                key: 'status',
                label: '状态',
                width: 14
            }
        ]
    },
    {
        id: 'pm-requirements-v1',
        name: '需求与验收清单',
        sheetName: '需求与验收',
        tableKey: 'requirementRows',
        maxRows: EXCEL_TEMPLATE_MAX_ROWS,
        rowHeight: 64,
        accentColor: '315A83',
        summaryColor: 'EBF2F8',
        fields: [
            {
                key: 'productName',
                label: '产品',
                required: true,
                valueType: 'text'
            },
            {
                key: 'owner',
                label: '负责人',
                emptyLabel: '待确认',
                valueType: 'text'
            },
            {
                key: 'dataNote',
                label: '数据说明',
                required: true,
                valueType: 'text'
            }
        ],
        columns: [
            {
                key: 'id',
                label: '需求编号',
                width: 16,
                required: true,
                valueType: 'text'
            },
            {
                key: 'requirement',
                label: '需求描述',
                width: 36,
                required: true,
                valueType: 'text'
            },
            {
                key: 'scenario',
                label: '用户与场景',
                width: 30,
                required: true,
                valueType: 'text'
            },
            {
                key: 'priority',
                label: '优先级',
                width: 12,
                required: true,
                allowedValues: [
                    'P0',
                    'P1',
                    'P2',
                    '待定'
                ]
            },
            {
                key: 'owner',
                label: '负责人',
                width: 16,
                emptyLabel: '待确认',
                valueType: 'text'
            },
            {
                key: 'acceptanceCriteria',
                label: '验收条件',
                width: 42,
                required: true,
                valueType: 'text'
            },
            {
                key: 'result',
                label: '验收结果',
                width: 18,
                required: true,
                allowedValues: [
                    '待验收',
                    '通过',
                    '未通过',
                    '不适用'
                ],
                summary: {
                    countValue: '通过',
                    label: '申报通过'
                }
            },
            {
                key: 'evidence',
                label: '验收证据',
                width: 36,
                valueType: 'text'
            },
            {
                key: 'targetVersion',
                label: '目标版本',
                width: 18,
                emptyLabel: '待确认',
                valueType: 'text'
            }
        ]
    },
    {
        id: 'pm-competitor-matrix-v1',
        name: '竞品对比矩阵',
        sheetName: '竞品对比',
        tableKey: 'comparisonRows',
        maxRows: EXCEL_TEMPLATE_MAX_ROWS,
        rowHeight: 64,
        accentColor: '315A83',
        summaryColor: 'EBF2F8',
        fields: [
            {
                key: 'productName',
                label: '本品',
                required: true,
                valueType: 'text'
            },
            {
                key: 'competitorA',
                label: '竞品 A',
                required: true,
                valueType: 'text'
            },
            {
                key: 'competitorB',
                label: '竞品 B',
                emptyLabel: '未填写',
                valueType: 'text'
            },
            {
                key: 'checkedDate',
                label: '汇总日',
                notFuture: true,
                valueType: 'date',
                numberFormat: 'yyyy-mm-dd'
            },
            {
                key: 'dataNote',
                label: '数据说明',
                required: true,
                valueType: 'text'
            }
        ],
        columns: [
            {
                key: 'dimension',
                label: '比较维度',
                width: 20,
                required: true,
                valueType: 'text'
            },
            {
                key: 'criterion',
                label: '比较口径',
                width: 34,
                required: true,
                valueType: 'text'
            },
            {
                key: 'ownStatus',
                label: '本品状态',
                width: 18,
                required: true,
                allowedValues: [
                    '支持',
                    '部分支持',
                    '不支持',
                    '待核实'
                ]
            },
            {
                key: 'ownEvidence',
                label: '本品证据',
                width: 30,
                valueType: 'text'
            },
            {
                key: 'competitorAStatus',
                label: '竞品 A 状态',
                width: 18,
                required: true,
                allowedValues: [
                    '支持',
                    '部分支持',
                    '不支持',
                    '待核实'
                ]
            },
            {
                key: 'evidenceA',
                label: '竞品 A 证据',
                width: 30,
                valueType: 'text'
            },
            {
                key: 'competitorBStatus',
                label: '竞品 B 状态',
                width: 18,
                emptyLabel: '未填写',
                allowedValues: [
                    '支持',
                    '部分支持',
                    '不支持',
                    '待核实',
                    '不适用'
                ]
            },
            {
                key: 'evidenceB',
                label: '竞品 B 证据',
                width: 30,
                valueType: 'text'
            },
            {
                key: 'conclusion',
                label: '已核实差异',
                width: 44,
                valueType: 'text'
            },
            {
                key: 'owner',
                label: '核实负责人',
                width: 18,
                emptyLabel: '待确认',
                valueType: 'text'
            }
        ]
    },
    operatorCompetitorTemplate,
    studyTemplate,
    {
        id: 'pm-release-plan-v1',
        name: '版本规划',
        sheetName: '版本规划',
        tableKey: 'releaseRows',
        maxRows: EXCEL_TEMPLATE_MAX_ROWS,
        rowHeight: 64,
        accentColor: '315A83',
        summaryColor: 'EBF2F8',
        dateRange: {
            startKey: 'startDate',
            endKey: 'endDate'
        },
        fields: [
            {
                key: 'productName',
                label: '产品',
                required: true,
                valueType: 'text'
            },
            {
                key: 'owner',
                label: '规划负责人',
                emptyLabel: '待确认',
                valueType: 'text'
            },
            {
                key: 'dataNote',
                label: '数据说明',
                required: true,
                valueType: 'text'
            }
        ],
        columns: [
            {
                key: 'requirementId',
                label: '任务编号',
                width: 17,
                required: true,
                valueType: 'text'
            },
            {
                key: 'item',
                label: '规划事项',
                width: 32,
                required: true,
                valueType: 'text'
            },
            {
                key: 'version',
                label: '版本号',
                width: 18,
                valueType: 'text'
            },
            {
                key: 'owner',
                label: '负责人',
                width: 16,
                emptyLabel: '待确认',
                valueType: 'text'
            },
            {
                key: 'priority',
                label: '优先级',
                width: 12,
                required: true,
                allowedValues: [
                    'P0',
                    'P1',
                    'P2',
                    '待定'
                ]
            },
            {
                key: 'startDate',
                label: '计划开始',
                width: 16,
                valueType: 'date',
                numberFormat: 'yyyy-mm-dd'
            },
            {
                key: 'endDate',
                label: '计划结束',
                width: 16,
                valueType: 'date',
                numberFormat: 'yyyy-mm-dd'
            },
            {
                key: 'status',
                label: '执行状态',
                width: 18,
                allowedValues: [
                    '待开始',
                    '进行中',
                    '已完成',
                    '受阻',
                    '已取消',
                    '不适用'
                ],
                summary: {
                    countValue: '已完成',
                    label: '申报完成'
                }
            },
            {
                key: 'estimatedDays',
                label: '预计人日',
                width: 16,
                valueType: 'number',
                minimum: 0,
                summary: 'sum-if-complete',
                numberFormat: '0.0'
            },
            {
                key: 'riskDependencies',
                label: '风险与依赖',
                width: 38,
                valueType: 'text'
            },
            {
                key: 'evidence',
                label: '完成证据',
                width: 32,
                valueType: 'text'
            },
            {
                key: 'planningCategory',
                label: '规划归类',
                width: 16,
                allowedValues: [
                    '本版交付',
                    '下版候选',
                    '后续验证'
                ]
            },
            {
                key: 'approvalStatus',
                label: '批准状态',
                width: 15,
                allowedValues: [
                    '待审批',
                    '已批准',
                    '未批准'
                ]
            },
            {
                key: 'predecessorId',
                label: '前置任务编号',
                width: 17,
                valueType: 'text'
            }
        ]
    }
];
for (const template of [
    ...EXCEL_TEMPLATES,
    legacyOperatorCompetitorTemplate
]){
    if (template.tableKey === 'releaseRows' || template.tableKey === 'comparisonRows' && template !== studyTemplate) {
        template.fields.push(...briefFields(template.tableKey === 'releaseRows'));
    }
    if (template.tableKey === 'comparisonRows' && template !== studyTemplate) {
        template.sourceInputs = sourceInputs(template.id !== OPERATOR_COMPETITOR_TEMPLATE_ID);
        if (!template.columns.some((c)=>c.key === 'followUp')) {
            template.columns.push({
                key: 'followUp',
                label: '资料缺口与核实动作',
                width: 40,
                valueType: 'text'
            });
        }
        for (const column of template.columns){
            if (/Status$/.test(column.key)) {
                column.required = false;
                column.allowedValues = [
                    ...new Set([
                        ...column.allowedValues ?? [],
                        '已核实'
                    ])
                ];
            }
        }
    }
    if ([
        'releaseRows',
        'requirementRows'
    ].includes(template.tableKey)) {
        template.columns.push({
            key: 'verificationRecord',
            label: '核验记录定位',
            width: 24,
            valueType: 'text'
        });
    }
    if (template.tableKey === 'requirementRows') {
        template.fields.push({
            key: 'blankTemplate',
            label: '空白模板',
            allowedValues: [
                'true',
                'false'
            ]
        });
    }
}
const EXCEL_TEMPLATE_BY_ID = new Map([
    ...EXCEL_TEMPLATES,
    legacyOperatorCompetitorTemplate
].map((template)=>[
        template.id,
        template
    ]));
export function getExcelTemplate(templateId) {
    return EXCEL_TEMPLATE_BY_ID.get(templateId);
}
