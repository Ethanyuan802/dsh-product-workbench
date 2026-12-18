import { createRequire } from 'node:module'
import type { Cell } from 'xlsx-populate'

// 1.21.0's public style() getter clones styles, loses omitted apply* flags and
// may emit <fill/>. Copy the same-workbook xf only, failing closed on upgrades.
type StyleReference = Cell & { _styleId?: number; _style?: { id(): number } }
const requireHere = createRequire(import.meta.url)
export function copySameWorkbookStyle(source: StyleReference, target: StyleReference) {
  if (requireHere('xlsx-populate/package.json').version !== '1.21.0') {
    throw new Error('表格组件版本已变化，请先核对模板行样式兼容性。')
  }
  const styleId = source._style?.id() ?? source._styleId
  delete target._style
  if (styleId === undefined) delete target._styleId
  else target._styleId = styleId
}
