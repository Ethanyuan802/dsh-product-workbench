const mc = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const ac = 'http://schemas.microsoft.com/office/spreadsheetml/2010/11/ac';
function matches(node, names, ns, parents) {
    if (typeof node !== 'object') return false;
    const separator = node.name.indexOf(':');
    if (!names.includes(node.name.slice(separator + 1))) return false;
    const key = separator === -1 ? 'xmlns' : 'xmlns:' + node.name.slice(0, separator);
    return [
        node,
        ...parents
    ].find((n)=>Object.hasOwn(n.attributes, key))?.attributes[key] === ns;
}
function localPath(node, parents) {
    if (!matches(node, [
        'absPath'
    ], ac, parents)) return false;
    const url = node.attributes.url;
    return typeof url === 'string' && /^(?:file:|[a-z]:[\\/]|[\\/])/iu.test(url.trim());
}
export function outputWorkbook(workbook) {
    const root = workbook._node;
    if (!Array.isArray(root?.children)) throw new Error('无法检查工作簿的本地路径元数据，请核对表格组件版本。');
    root.children = root.children.filter((item)=>{
        if (localPath(item, [
            root
        ])) return false;
        if (!matches(item, [
            'AlternateContent'
        ], mc, [
            root
        ])) return true;
        let removed = false;
        let hasOtherContent = false;
        for (const branch of item.children){
            if (!matches(branch, [
                'Choice',
                'Fallback'
            ], mc, [
                item,
                root
            ])) {
                hasOtherContent = true;
                continue;
            }
            const size = branch.children.length;
            branch.children = branch.children.filter((child)=>!localPath(child, [
                    branch,
                    item,
                    root
                ]));
            removed ||= branch.children.length !== size;
            hasOtherContent ||= branch.children.length > 0;
        }
        return !removed || hasOtherContent;
    });
    return workbook.outputAsync();
}
