/** Office domain logic for the product workbench. */
export type OfficeCellValue = string | number | boolean | null

export type ExcelWorkbookGenerationSpec = {
  templateId: string
  title?: string
  period?: string
  fields?: Record<string, OfficeCellValue>
  tables: Record<string, Array<Record<string, OfficeCellValue>>>
}

export type ExcelGenerateWorkbookParams = ExcelWorkbookGenerationSpec & {
  outputName?: string
}

export type XlsxSetCellsOperation = {
  type: 'xlsx.setCells'
  sheet: string
  cells: Array<{ cell: string; value: OfficeCellValue }> | Record<string, OfficeCellValue>
}

export type XlsxFillRowsOperation = {
  type: 'xlsx.fillRows'
  sheet: string
  headerRow?: number
  startRow?: number
  templateRow?: number
  rows: Array<Record<string, OfficeCellValue>>
}

export type PptxReplaceTextOperation = {
  type: 'pptx.replaceText'
  find: string
  replace: string
  slide?: number
}

export type DocxReplaceTextOperation = {
  type: 'docx.replaceText'
  find: string
  replace: string
  occurrence?: number
}

export type PptxFillShapesOperation = {
  type: 'pptx.fillShapes'
  slide?: number
  shapes: Array<{ name: string; text: string }>
}

export type PptxAddSlideFromLayoutOperation = {
  type: 'pptx.addSlideFromLayout'
  layout?: number | string
  title?: string
  body?: string
  shapes?: Array<{ name: string; text: string }>
}

export type DeckThemeId = 'pm-report-v1'

export type PresentationChartSpec = {
  kind: 'bar' | 'line'
  x: string[]
  series: Array<{ name: string; values: number[] }>
}

export type PresentationCoverSlide = {
  type: 'cover'
  title: string
  subtitle?: string
}

export type PresentationAgendaSlide = {
  type: 'agenda'
  title?: string
  items: string[]
}

export type PresentationKeyMessageSlide = {
  type: 'key-message'
  title: string
  body?: string
  bullets?: string[]
}

export type PresentationChartWithInsightsSlide = {
  type: 'chart-with-insights'
  title: string
  chart: PresentationChartSpec
  body?: string
  insights: string[]
}

export type PresentationClosingSlide = {
  type: 'closing'
  title?: string
  subtitle?: string
  nextSteps?: string[]
  contact?: string
}

export type PresentationTableSlide = {
  type: 'table'
  title: string
  body?: string
  layout?: 'matrix'|'comparison'|'ledger'|'timeline'|'evidence'
  columns: string[]
  rows: string[][]
  note?: string
}

export type DeckGenerationSlide =
  | {type:'flow', title:string, body?:string, steps:{actor:string, action:string}[], exception:string}
  | {type:'alternatives', title:string, options:{name:string,formula:string,result:string}[], note?:string}
  | PresentationTableSlide
  | PresentationCoverSlide
  | PresentationAgendaSlide
  | PresentationKeyMessageSlide
  | PresentationChartWithInsightsSlide
  | PresentationClosingSlide

export type DeckGenerationSpec = {
  themeId: DeckThemeId
  title?: string
  slides: DeckGenerationSlide[]
}

export type OfficeOperation =
  | XlsxSetCellsOperation
  | XlsxFillRowsOperation
  | DocxReplaceTextOperation
  | PptxReplaceTextOperation
  | PptxFillShapesOperation
  | PptxAddSlideFromLayoutOperation

export type OfficeApplyEngineResult = {
  buffer: Buffer
  summary: string[]
}

export type ExcelGenerateWorkbookEngineResult = OfficeApplyEngineResult & {
  outputName: string
  templateId: string
  templateName: string
}
