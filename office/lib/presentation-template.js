export const PRESENTATION_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
export const BUILT_IN_PRESENTATION_THEME_ID = 'pm-report-v1';
export const BUILT_IN_PRESENTATION_TEMPLATE = {
    themeId: BUILT_IN_PRESENTATION_THEME_ID,
    defaultOutputName: '产品工作台-工作汇报.pptx',
    slideManifests: {
        flow: {
            type: 'flow',
            requiredSlots: [
                'title',
                'steps[2..5].actor',
                'steps[].action',
                'exception'
            ],
            optionalSlots: [
                'body'
            ],
            limits: {
                titleMaxChars: 28,
                bodyMaxChars: 90,
                itemMaxItems: 5,
                itemMaxChars: 40
            }
        },
        alternatives: {
            type: 'alternatives',
            requiredSlots: [
                'title',
                'options[2].name',
                'options[].formula',
                'options[].result'
            ],
            optionalSlots: [
                'note'
            ],
            limits: {
                titleMaxChars: 28,
                itemMaxItems: 2,
                itemMaxChars: 28
            }
        },
        table: {
            type: 'table',
            requiredSlots: [
                'slot.title',
                'slot.table'
            ],
            optionalSlots: [
                'slot.note',
                'body',
                'layout'
            ],
            limits: {
                titleMaxChars: 28,
                bodyMaxChars: 90
            }
        },
        cover: {
            type: 'cover',
            requiredSlots: [
                'slot.title'
            ],
            optionalSlots: [
                'slot.subtitle',
                'slot.footer.pageNumber'
            ],
            limits: {
                titleMaxChars: 28,
                subtitleMaxChars: 42
            }
        },
        agenda: {
            type: 'agenda',
            requiredSlots: [
                'slot.title',
                'slot.body.1'
            ],
            optionalSlots: [
                'slot.body.2',
                'slot.body.3',
                'slot.body.4',
                'slot.body.5',
                'slot.body.6',
                'slot.body.7',
                'slot.body.8'
            ],
            limits: {
                titleMaxChars: 28,
                itemMaxItems: 8,
                itemMaxChars: 36
            }
        },
        'key-message': {
            type: 'key-message',
            requiredSlots: [
                'slot.title'
            ],
            optionalSlots: [
                'slot.body.1',
                'slot.body.2',
                'slot.body.3'
            ],
            limits: {
                titleMaxChars: 28,
                bodyMaxChars: 120,
                bulletMaxItems: 3,
                bulletMaxChars: 42
            }
        },
        'chart-with-insights': {
            type: 'chart-with-insights',
            requiredSlots: [
                'slot.title',
                'slot.chart.main'
            ],
            optionalSlots: [
                'slot.body.1',
                'slot.body.2',
                'slot.body.3',
                'slot.chart.context'
            ],
            limits: {
                titleMaxChars: 28,
                bodyMaxChars: 52,
                insightMaxItems: 3,
                insightMaxChars: 36,
                chartMaxCategories: 12,
                chartMaxSeries: 3
            }
        },
        closing: {
            type: 'closing',
            requiredSlots: [
                'slot.title'
            ],
            optionalSlots: [
                'slot.subtitle',
                'slot.body.1',
                'slot.body.2',
                'slot.body.3'
            ],
            limits: {
                titleMaxChars: 28,
                subtitleMaxChars: 42,
                bulletMaxItems: 3,
                bulletMaxChars: 36
            }
        }
    }
};
export function getSlideManifest(type) {
    return BUILT_IN_PRESENTATION_TEMPLATE.slideManifests[type];
}
