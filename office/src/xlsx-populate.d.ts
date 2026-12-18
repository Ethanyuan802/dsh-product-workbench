declare module 'xlsx-populate' {
  type CellValue = string | number | boolean | Date | null | undefined

  export type Cell = {
    rowNumber(): number
    columnNumber(): number
    address(): string
    dataValidation(): Record<string, unknown> | undefined
    dataValidation(value: Record<string, unknown> | string | null): Cell
    value(): CellValue
    value(value: CellValue | CellValue[][]): Cell
    formula(): string | undefined
    formula(formula: string): Cell
    style(name: string): unknown
    style(names: string[]): Record<string, unknown>
    style(name: string, value: unknown): Cell
    style(values: Record<string, unknown>): Cell
  }

  export type Column = {
    width(): number | undefined
    width(value: number | undefined | null): Column
    hidden(): boolean
    hidden(value: boolean): Column
    style(name: string): unknown
    style(names: string[]): Record<string, unknown>
    style(name: string, value: unknown): Column
    style(values: Record<string, unknown>): Column
  }

  export type Row = {
    cell(columnNameOrNumber: string | number): Cell
    height(): number | undefined
    height(value: number | undefined | null): Row
    hidden(): boolean
    hidden(value: boolean): Row
    style(name: string): unknown
    style(names: string[]): Record<string, unknown>
    style(name: string, value: unknown): Row
    style(values: Record<string, unknown>): Row
  }

  export type Range = {
    dataValidation(value: Record<string, unknown>): Range
    autoFilter(): Range
    address(): string
    value(): CellValue[][]
    value(value: CellValue | CellValue[][]): Range
    formula(): string | undefined
    formula(formula: string): Range
    merged(): boolean
    merged(merged: boolean): Range
    style(name: string): unknown
    style(names: string[]): Record<string, unknown>
    style(name: string, value: unknown): Range
    style(values: Record<string, unknown>): Range
    startCell(): Cell
    endCell(): Cell
  }

  export type Sheet = {
    name(): string
    name(value: string): Sheet
    cell(address: string): Cell
    cell(rowNumber: number, columnNameOrNumber: string | number): Cell
    row(rowNumber: number): Row
    column(columnNameOrNumber: string | number): Column
    range(address: string): Range
    usedRange(): Range | undefined
    printOptions(attributeName: string): boolean
    printOptions(attributeName: string, attributeEnabled: boolean | undefined): Sheet
    printGridLines(): boolean
    printGridLines(enabled: boolean): Sheet
    pageMarginsPreset(): string | undefined
    pageMarginsPreset(presetName: string | undefined): Sheet
    freezePanes(xSplit: number, ySplit: number): Sheet
    freezePanes(topLeftCell: string): Sheet
  }

  export type Workbook = {
    addSheet(name: string): Sheet
    sheets(): Sheet[]
    sheet(indexOrName: number | string): Sheet | undefined
    outputAsync(): Promise<Buffer>
    outputAsync(opts: string | Record<string, unknown>): Promise<Buffer | ArrayBuffer | Uint8Array>
  }

  const XlsxPopulate: {
    dateToNumber(date: Date): number
    numberToDate(value: number): Date
    fromBlankAsync(): Promise<Workbook>
    fromDataAsync(data: Buffer | ArrayBuffer | Uint8Array): Promise<Workbook>
  }

  export default XlsxPopulate
}
