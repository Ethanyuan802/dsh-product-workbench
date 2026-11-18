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
            label: '核验日期',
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
            width: 22,
            required: true,
            allowedValues: operatorStatusValues
        },
        {
            key: 'evidenceA',
            label: '竞品 A 证据',
            width: 38,
            valueType: 'text'
        },
        {
            key: 'competitorBStatus',
            label: '竞品 B 状态',
            width: 22,
            required: true,
            allowedValues: operatorStatusValues
        },
        {
            key: 'evidenceB',
            label: '竞品 B 证据',
            width: 38,
            valueType: 'text'
        },
        {
            key: 'conclusion',
            label: '差异与后续核实',
            width: 40,
            required: true,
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
                width: 18
            },
            {
                key: 'customerCount',
                label: '客户数',
                width: 12,
                numberFormat: '#,##0',
                summary: 'sum'
            },
            {
                key: 'amount',
                label: '销售额',
                width: 16,
                numberFormat: '#,##0',
                summary: 'sum'
            },
            {
                key: 'conversionRate',
                label: '转化率',
                width: 12,
                numberFormat: '0.00%',
                summary: 'average'
            }
        ]
    },
    {
        id: 'project-schedule-v1',
        name: '项目排期',
        sheetName: '项目排期',
        tableKey: 'taskRows',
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
                width: 14,
                numberFormat: 'yyyy-mm-dd'
            },
            {
                key: 'endDate',
                label: '结束日期',
                width: 14,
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
                width: 14,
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
                    label: '通过数'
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
                label: '核实日期',
                emptyLabel: '待确认',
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
                label: '差异与后续核实',
                width: 40,
                required: true,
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
                key: 'version',
                label: '版本',
                width: 16,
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
                key: 'requirementId',
                label: '关联需求',
                width: 18,
                required: true,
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
                emptyLabel: '待确认',
                valueType: 'date',
                numberFormat: 'yyyy-mm-dd'
            },
            {
                key: 'endDate',
                label: '计划结束',
                width: 16,
                emptyLabel: '待确认',
                valueType: 'date',
                numberFormat: 'yyyy-mm-dd'
            },
            {
                key: 'status',
                label: '执行状态',
                width: 18,
                required: true,
                allowedValues: [
                    '待开始',
                    '进行中',
                    '已完成',
                    '受阻',
                    '已取消'
                ],
                summary: {
                    countValue: '已完成',
                    label: '完成数'
                }
            },
            {
                key: 'estimatedDays',
                label: '预计人日',
                width: 16,
                emptyLabel: '待确认',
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
                width: 36,
                valueType: 'text'
            }
        ]
    }
];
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
