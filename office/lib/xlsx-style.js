import { createRequire } from 'node:module';
const requireHere = createRequire(import.meta.url);
export function copySameWorkbookStyle(source, target) {
    if (requireHere('xlsx-populate/package.json').version !== '1.21.0') {
        throw new Error('表格组件版本已变化，请先核对模板行样式兼容性。');
    }
    const styleId = source._style?.id() ?? source._styleId;
    delete target._style;
    if (styleId === undefined) delete target._styleId;
    else target._styleId = styleId;
}
