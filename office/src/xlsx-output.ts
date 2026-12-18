import type { Workbook } from 'xlsx-populate'

// xlsx-populate 1.21.0 bundles a real Excel workbook containing the template
// author's local save directory. Work on the in-memory workbook part only.
type Element = { name: string; attributes: Record<string, unknown>; children: Child[] }
type Child = Element | string | number
const mc = 'http://schemas.openxmlformats.org/markup-compatibility/2006'
const ac = 'http://schemas.microsoft.com/office/spreadsheetml/2010/11/ac'

function matches(node: Child, names: string[], ns: string, parents: Element[]): node is Element {
  if (typeof node !== 'object') return false
  const separator = node.name.indexOf(':')
  if (!names.includes(node.name.slice(separator + 1))) return false
  const key = separator === -1 ? 'xmlns' : 'xmlns:' + node.name.slice(0, separator)
  return [node, ...parents].find(n => Object.hasOwn(n.attributes, key))?.attributes[key] === ns
}

function localPath(node: Child, parents: Element[]) {
  if (!matches(node, ['absPath'], ac, parents)) return false
  const url = node.attributes.url
  return typeof url === 'string' && /^(?:file:|[a-z]:[\\/]|[\\/])/iu.test(url.trim())
}

export function outputWorkbook(workbook: Workbook) {
  const root = (workbook as Workbook & { _node?: Element })._node
  if (!Array.isArray(root?.children)) throw new Error('无法检查工作簿的本地路径元数据，请核对表格组件版本。')
  root.children = root.children.filter(item => {
    if (localPath(item, [root])) return false
    if (!matches(item, ['AlternateContent'], mc, [root])) return true
    let removed = false
    let hasOtherContent = false
    for (const branch of item.children) {
      if (!matches(branch, ['Choice', 'Fallback'], mc, [item, root])) {
        hasOtherContent = true
        continue
      }
      const size = branch.children.length
      branch.children = branch.children.filter(child => !localPath(child, [branch, item, root]))
      removed ||= branch.children.length !== size
      hasOtherContent ||= branch.children.length > 0
    }
    // An empty Choice can still suppress a Fallback. Keep the whole group
    // whenever it contains any other content.
    return !removed || hasOtherContent
  })
  return workbook.outputAsync()
}
